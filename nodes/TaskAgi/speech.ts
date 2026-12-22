import { NodeOperationError } from 'n8n-workflow';
import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
} from 'n8n-workflow';

const api = 'https://taskagi.net/api/hypervoice/v5/';
const messages: Record<number, string> = {
	401: 'Check your TaskAGI API key in the credential.',
	403: 'Check your TaskAGI plan and remaining minutes with Get Usage.',
	404: 'The voice is unavailable. Check List Voices or wait for the clone to finish processing.',
	422: 'Check your text, voice and speed.',
	429: 'TaskAGI is busy or rate limited. Wait before retrying.',
};

type Action = 'usage' | 'voices' | 'tts' | 'tts/keyed' | 'history';

function failureMessage(path: Action, code: number, reason?: unknown): string {
	if (code === 429 && reason === 'daily_limit')
		return 'Free voice daily allowance reached. Try again tomorrow.';
	if (code === 429 && reason === 'busy')
		return 'A voice request is still running. Wait for it to finish before retrying.';
	if (code === 409 && reason === 'key_conflict')
		return 'This script ID is already used with different settings. Change the revision ID for a new take.';
	if (code === 409)
		return 'Generation pending or unconfirmed. Check List Recordings before retrying with the same script ID.';
	if (code === 404 && path === 'tts/keyed' && reason !== 'voice_unavailable')
		return 'Protected generation or the selected voice is unavailable. Check List Voices. No unprotected retry was made.';
	return (
		messages[code] ??
		(path.startsWith('tts')
			? 'Speech generation could not be confirmed. Check your TaskAGI history before retrying.'
			: 'Unable to load TaskAGI data. Check your credential and connection.')
	);
}

export async function request(
	context: IExecuteFunctions | ILoadOptionsFunctions,
	path: Action,
	body?: IDataObject,
	key?: string,
	qs?: IDataObject,
): Promise<IDataObject> {
	let response;
	try {
		response = await context.helpers.httpRequestWithAuthentication.call(context, 'taskAgiApi', {
			method: body ? 'POST' : 'GET',
			url: api + path,
			...(body ? { body } : {}),
			...(key ? { headers: { 'Idempotency-Key': key } } : {}),
			...(qs ? { qs } : {}),
			json: true,
			disableFollowRedirect: true,
			returnFullResponse: true,
			ignoreHttpStatusErrors: true,
			timeout: body ? 180000 : 20000,
		});
	} catch (failure) {
		const error = failure as {
			statusCode?: number;
			httpCode?: string;
			response?: { status?: number; data?: IDataObject };
		};
		throw new NodeOperationError(
			context.getNode(),
			failureMessage(
				path,
				Number(error?.response?.status ?? error?.statusCode ?? error?.httpCode),
				error?.response?.data?.error,
			),
		);
	}
	const result = response?.body;
	if (response?.statusCode !== 200 || result?.success !== true)
		throw new Error(failureMessage(path, response?.statusCode, result?.error));
	return result;
}

function preview(sample: unknown) {
	if (typeof sample !== 'string') return '';
	const path = sample.replace(/^https:\/\/taskagi\.net\//, '').replace(/^\//, '');
	if (!/^(?:public\/)?(?:resources|storage)\/[a-zA-Z0-9_/-]+\.(mp3|wav|webm)$/i.test(path))
		return '';
	return 'https://taskagi.net/' + path;
}

export function voices(response: IDataObject) {
	const output: Array<{
		name: string;
		voice: string;
		group: string;
		language: string;
		directable: boolean;
		gender: string;
		category: string;
		preview_url?: string;
	}> = [];
	for (const [key, group] of [
		['voices', 'Library'],
		['standard', 'Free'],
		['clones', 'Clone'],
	]) {
		const rows = response[key];
		if (!Array.isArray(rows)) continue;
		for (const row of rows as IDataObject[]) {
			const id = key === 'voices' ? row?.name : row?.id;
			if (typeof id !== 'string' || !id || typeof row.name !== 'string') continue;
			const voice = {
				name: row.name,
				voice: id,
				group,
				language: typeof row.language === 'string' ? row.language : '',
				directable: row.directable === true,
				gender: typeof row.gender === 'string' ? row.gender : '',
				category: typeof row.category === 'string' ? row.category : '',
				...(key !== 'clones' && preview(row.sample) ? { preview_url: preview(row.sample) } : {}),
			};
			output.push(voice);
			if (key === 'clones' && Array.isArray(row.languages)) {
				for (const language of row.languages) {
					if (typeof language === 'string' && language)
						output.push({ ...voice, language, voice: id + '@' + language });
				}
			}
		}
	}
	if (!output.length) throw new Error('No voices were returned for this TaskAGI account.');
	return output;
}

export function filterVoices(catalog: ReturnType<typeof voices>, filters: IDataObject) {
	return catalog.filter((v) => {
		if (filters.directable && !v.directable) return false;
		if (filters.group && v.group !== filters.group) return false;
		for (const field of ['language', 'category', 'name', 'gender'] as const) {
			const query = String(filters[field] ?? '')
				.trim()
				.toLowerCase();
			const value = v[field].toLowerCase();
			if (query && (field === 'gender' ? query !== value : !value.includes(query))) return false;
		}
		return true;
	});
}

export function scriptParameters(context: IExecuteFunctions, index: number) {
	const options = context.getNodeParameter('options', index, {}) as IDataObject;
	const delivery = options.delivery ?? '';
	if (
		typeof delivery !== 'string' ||
		(delivery && !['happy', 'sad', 'surprised', 'angry', 'fearful'].includes(delivery))
	)
		throw new Error('Choose a supported delivery.');
	const rawKey = options.scriptId ?? '';
	if (
		typeof rawKey !== 'string' ||
		('scriptId' in options && !/^[a-zA-Z0-9._:-]{1,128}$/.test(rawKey))
	)
		throw new Error(
			'Use 1 to 128 letters, digits, dots, hyphens, underscores or colons for the script ID.',
		);
	const text = context.getNodeParameter('text', index);
	const voice = context.getNodeParameter('voice', index);
	const speed = context.getNodeParameter('speed', index, 1);
	const output = context.getNodeParameter('output', index, 'file');
	if (
		typeof text !== 'string' ||
		!text.trim() ||
		Array.from(text).length + (delivery ? delivery.length + 3 : 0) > 5000
	) {
		throw new Error('Provide text between 1 and 5,000 characters including the delivery tag.');
	}
	if (typeof voice !== 'string' || !voice.trim())
		throw new Error('Select a voice or supply its key.');
	if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0.5 || speed > 2) {
		throw new Error('Speed must be between 0.5 and 2.');
	}
	if (output !== 'url' && output !== 'file') throw new Error('Choose the MP3 or URL output.');
	return {
		text: delivery ? '[' + delivery + '] ' + text : text,
		voice: voice.trim(),
		speed,
		output,
		key: rawKey,
		delivery,
	};
}

export function validAudio(url: unknown): url is string {
	return (
		typeof url === 'string' &&
		/^https:\/\/taskagi\.net\/(?:public\/)?storage\/resources\/audio\/[a-zA-Z0-9_-]+\.mp3$/.test(
			url,
		)
	);
}

export async function generate(
	context: IExecuteFunctions,
	params: ReturnType<typeof scriptParameters>,
): Promise<INodeExecutionData> {
	const { text, voice, speed, output, key } = params;
	const result = await request(
		context,
		key ? 'tts/keyed' : 'tts',
		{ text, voice, speed, format: 'mp3' },
		key,
	);
	const url = result.audio_url;
	if (!validAudio(url))
		throw new Error('Unexpected audio URL. Check TaskAGI history before generating again.');
	const json = {
		audio_url: url,
		voice,
		format: 'mp3',
		...(key ? { script_id: key, replayed: result.replayed === true } : {}),
	};
	if (output === 'url') return { json };
	return download(context, url, json);
}

export async function download(
	context: IExecuteFunctions,
	url: unknown,
	json: IDataObject = {},
): Promise<INodeExecutionData> {
	if (!validAudio(url)) throw new Error('Choose a TaskAGI MP3 URL from List Recordings.');
	const recording = { ...json, audio_url: url, format: 'mp3' };
	// Fetch the public file without sending the TaskAGI credential or following redirects.
	try {
		const audio = await context.helpers.httpRequest({
			url,
			method: 'GET',
			encoding: 'arraybuffer',
			disableFollowRedirect: true,
			timeout: 60000,
		});
		const data = Buffer.isBuffer(audio) ? audio : Buffer.from(audio);
		if (
			data.length < 4 ||
			(data.toString('ascii', 0, 3) !== 'ID3' && !(data[0] === 0xff && (data[1] & 0xe0) === 0xe0))
		) {
			throw new Error('Invalid MP3 data.');
		}
		const file = await context.helpers.prepareBinaryData(data, url.split('/').pop(), 'audio/mpeg');
		return { json: recording, binary: { data: file } };
	} catch {
		const error =
			'Speech was generated but the MP3 download failed. Use Download Recording with the audio URL or find it in List Recordings. Avoid generating again.';
		if (context.continueOnFail()) return { json: { ...recording, error, download_failed: true } };
		throw new NodeOperationError(context.getNode(), error);
	}
}
