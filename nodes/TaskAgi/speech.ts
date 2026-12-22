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
	429: 'TaskAGI is busy. Wait for any previous voice request to finish before retrying.',
};

export async function request(
	context: IExecuteFunctions | ILoadOptionsFunctions,
	path: 'usage' | 'voices' | 'tts',
	body?: IDataObject,
): Promise<IDataObject> {
	let result: IDataObject;
	try {
		result = await context.helpers.httpRequestWithAuthentication.call(context, 'taskAgiApi', {
			method: body ? 'POST' : 'GET',
			url: api + path,
			...(body ? { body } : {}),
			json: true,
			disableFollowRedirect: true,
			timeout: body ? 180000 : 20000,
		});
	} catch (failure) {
		const error = failure as {
			statusCode?: number;
			httpCode?: string;
			response?: { status?: number };
		};
		const code = Number(error?.response?.status ?? error?.statusCode ?? error?.httpCode);
		throw new NodeOperationError(
			context.getNode(),
			messages[code] ??
				(body
					? 'Speech generation could not be confirmed. Check your TaskAGI history before retrying.'
					: 'Unable to load TaskAGI data. Check your credential and connection.'),
		);
	}
	if (result?.success !== true) {
		throw new Error(
			body
				? 'Check TaskAGI history before trying this generation again.'
				: 'Unexpected response from TaskAGI.',
		);
	}
	return result;
}

export function voices(response: IDataObject) {
	const output: Array<{
		name: string;
		voice: string;
		group: string;
		language: string;
		directable: boolean;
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

export async function generate(
	context: IExecuteFunctions,
	index: number,
): Promise<INodeExecutionData> {
	const text = context.getNodeParameter('text', index);
	const voice = context.getNodeParameter('voice', index);
	const speed = context.getNodeParameter('speed', index, 1);
	const output = context.getNodeParameter('output', index, 'file');
	if (typeof text !== 'string' || !text.trim() || Array.from(text).length > 5000) {
		throw new Error('Provide text between 1 and 5,000 characters.');
	}
	if (typeof voice !== 'string' || !voice.trim())
		throw new Error('Select a voice or supply its key.');
	if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0.5 || speed > 2) {
		throw new Error('Speed must be between 0.5 and 2.');
	}
	if (output !== 'url' && output !== 'file') throw new Error('Choose the MP3 or URL output.');
	const { audio_url: url } = await request(context, 'tts', {
		text,
		voice: voice.trim(),
		speed,
		format: 'mp3',
	});
	if (
		typeof url !== 'string' ||
		!/^https:\/\/taskagi\.net\/(?:public\/)?storage\/resources\/audio\/[a-zA-Z0-9_-]+\.mp3$/.test(
			url,
		)
	) {
		throw new Error('Unexpected audio URL. Check TaskAGI history before generating again.');
	}
	const json = { audio_url: url, voice: voice.trim(), format: 'mp3' };
	if (output === 'url') return { json };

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
			(data.toString('ascii', 0, 3) !== 'ID3' &&
				!(data[0] === 0xff && (data[1] & 0xe0) === 0xe0))
		) {
			throw new Error('Invalid MP3 data.');
		}
		const file = await context.helpers.prepareBinaryData(
			data,
			url.split('/').pop(),
			'audio/mpeg',
		);
		return { json, binary: { data: file } };
	} catch {
		throw new NodeOperationError(
			context.getNode(),
			'Speech was generated but the MP3 download failed. Recover it from TaskAGI history to avoid another charge.',
		);
	}
}
