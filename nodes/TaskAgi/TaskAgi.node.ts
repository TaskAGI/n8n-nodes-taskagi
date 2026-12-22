import {
	NodeConnectionTypes,
	NodeOperationError,
	type IDataObject,
	type IExecuteFunctions,
	type ILoadOptionsFunctions,
	type INodeExecutionData,
	type INodePropertyOptions,
	type INodeType,
	type INodeTypeDescription,
} from 'n8n-workflow';
import {
	request,
	voices,
	generate,
	download,
	validAudio,
	scriptParameters,
	filterVoices,
} from './speech';

export class TaskAgi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'TaskAGI',
		name: 'taskAgi',
		icon: { light: 'file:taskagi.svg', dark: 'file:taskagi.dark.svg' },
		usableAsTool: true,
		group: ['transform'],
		version: [1, 1.1],
		defaultVersion: 1.1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Create speech and check your TaskAGI voice library and usage',
		defaults: { name: 'TaskAGI' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'taskAgiApi', required: true }],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				default: 'generateSpeech',
				options: [
					{
						name: 'Download Recording',
						value: 'downloadRecording',
						action: 'Download a recording',
						description: 'Fetch an existing MP3 without generating speech',
					},
					{
						name: 'Generate Speech',
						value: 'generateSpeech',
						action: 'Generate speech',
						description: 'Convert text to an MP3 file or URL',
					},
					{
						name: 'Get Usage',
						value: 'getUsage',
						action: 'Get usage',
						description: 'Check used and remaining speech minutes',
					},
					{
						name: 'List Recordings',
						value: 'listRecordings',
						action: 'List recordings',
						description: 'Find recent TaskAGI MP3s without returning script text',
					},
					{
						name: 'List Voices',
						value: 'listVoices',
						action: 'List voices',
						description: 'Return one item for each available voice',
					},
				],
			},
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				typeOptions: { rows: 5 },
				required: true,
				default: '',
				placeholder: 'Welcome to the show.',
				description: 'The script to speak, up to 5,000 characters per item',
				displayOptions: { show: { operation: ['generateSpeech'] } },
			},
			{
				displayName: 'Voice Name or ID',
				name: 'voice',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getVoices' },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				displayOptions: { show: { operation: ['generateSpeech'] } },
			},
			{
				displayName: 'Speed',
				name: 'speed',
				required: true,
				type: 'number',
				default: 1,
				typeOptions: { minValue: 0.5, maxValue: 2, numberPrecision: 2 },
				description: 'Playback rate from 0.5 to 2. Cloned voices use their original speed.',
				displayOptions: { show: { operation: ['generateSpeech'] } },
			},
			{
				displayName: 'Output',
				name: 'output',
				required: true,
				type: 'options',
				options: [
					{ name: 'MP3 File and URL', value: 'file' },
					{ name: 'URL Only', value: 'url' },
				],
				default: 'file',
				description: 'The MP3 file is available in the binary field named data',
				displayOptions: { show: { operation: ['generateSpeech'] } },
			},
			{
				displayName: 'Maximum Scripts',
				name: 'maxScripts',
				required: true,
				type: 'number',
				default: 1,
				noDataExpression: true,
				typeOptions: { minValue: 1, maxValue: 100 },
				displayOptions: { show: { operation: ['generateSpeech'], '@version': [1.1] } },
				description:
					'Stop before generating if the input exceeds this count. Increase only for intentional batches with unique script IDs.',
			},
			{
				displayName: 'Additional Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				displayOptions: { show: { operation: ['generateSpeech'] } },
				options: [
					{
						displayName: 'Delivery',
						name: 'delivery',
						type: 'options',
						default: '',
						description:
							'Choose a direction for a directable voice. The direction counts toward the script length.',
						options: [
							{ name: 'Angry', value: 'angry' },
							{ name: 'As Written', value: '' },
							{ name: 'Fearful', value: 'fearful' },
							{ name: 'Happy', value: 'happy' },
							{ name: 'Sad', value: 'sad' },
							{ name: 'Surprised', value: 'surprised' },
						],
					},
					{
						displayName: 'Script ID',
						name: 'scriptId',
						type: 'string',
						default: '',
						placeholder: 'campaign-42-row-7-v1',
						description:
							'Stable ID per script revision. Required for new batches. Reusing the ID with identical settings within 24 hours retrieves the original result. Change it for a new take.',
					},
				],
			},
			{
				displayName: 'Audio URL',
				name: 'audioUrl',
				type: 'string',
				default: '',
				required: true,
				displayOptions: { show: { operation: ['downloadRecording'] } },
				description: 'TaskAGI MP3 link from List Recordings or Generate Speech',
			},
			{
				displayName: 'Filters',
				name: 'historyFilters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { operation: ['listRecordings'] } },
				options: [
					{
						displayName: 'Search',
						name: 'search',
						type: 'string',
						default: '',
						description: 'Find a recording by script text or voice name',
					},
				],
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: { minValue: 1, maxValue: 50 },
				displayOptions: { show: { operation: ['listRecordings'] } },
				description: 'Max number of results to return',
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { operation: ['listVoices'] } },
				options: [
					{
						displayName: 'Category',
						name: 'category',
						type: 'string',
						default: '',
						description: 'Match part of the voice category',
					},
					{
						displayName: 'Directable Only',
						name: 'directable',
						type: 'boolean',
						default: false,
						description: 'Whether to show only voices with delivery controls',
					},
					{
						displayName: 'Gender',
						name: 'gender',
						type: 'string',
						default: '',
						description: 'Exact gender as shown by the catalog',
					},
					{
						displayName: 'Group',
						name: 'group',
						type: 'options',
						default: '',
						options: [
							{ name: 'All', value: '' },
							{ name: 'Clone', value: 'Clone' },
							{ name: 'Free', value: 'Free' },
							{ name: 'Library', value: 'Library' },
						],
					},
					{
						displayName: 'Language',
						name: 'language',
						type: 'string',
						default: '',
						description: 'Match part of the language name or locale returned by TaskAGI',
					},
					{
						displayName: 'Name',
						name: 'name',
						type: 'string',
						default: '',
						description: 'Match part of the voice name',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getVoices(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return voices(await request(this, 'voices')).map((v) => ({
					name: [v.name, v.group, v.language, v.directable ? 'Directable' : '']
						.filter(Boolean)
						.join(' · '),
					value: v.voice,
				}));
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const results: INodeExecutionData[] = [];
		let usage: IDataObject | undefined;
		let catalog: ReturnType<typeof voices> | undefined;

		if (!items.length) return [[]];
		const operation = this.getNodeParameter('operation', 0);
		const scripts = new Map<number, ReturnType<typeof scriptParameters>>();
		const validation = new Map<number, Error>();
		if (operation === 'generateSpeech') {
			const batch = items.length > 1;
			const safeBatch = batch && this.getNode().typeVersion >= 1.1;
			if (safeBatch) {
				const max = Number(this.getNodeParameter('maxScripts', 0, 1));
				if (!Number.isInteger(max) || max < 1 || max > 100 || items.length > max)
					throw new NodeOperationError(
						this.getNode(),
						'Received ' +
							items.length +
							' scripts. Filter the input or increase Maximum Scripts for an intentional batch.',
					);
			}
			const seen = new Set<string>();
			const hasCatalog =
				batch &&
				items.some(
					(item) =>
						typeof item.json.voice === 'string' &&
						typeof item.json.directable === 'boolean' &&
						['Library', 'Free', 'Clone'].includes(String(item.json.group)),
				);
			for (let i = 0; i < items.length; i++) {
				try {
					const script = scriptParameters(this, i);
					if ((safeBatch || hasCatalog) && !script.key)
						throw new NodeOperationError(
							this.getNode(),
							'Filter to one voice or provide a unique script ID for each item.',
						);
					if (script.key && seen.has(script.key))
						throw new NodeOperationError(
							this.getNode(),
							'Duplicate script ID. Give each input a unique ID.',
						);
					if (script.key) seen.add(script.key);
					if (script.delivery) {
						catalog ??= voices(await request(this, 'voices'));
						if (!catalog.some((v) => v.voice === script.voice && v.directable))
							throw new NodeOperationError(
								this.getNode(),
								'Select a directable voice or set Delivery to As Written.',
							);
					}
					scripts.set(i, script);
				} catch (error) {
					const message = error instanceof Error ? error.message : 'Check the speech parameters.';
					if (safeBatch || hasCatalog || !this.continueOnFail())
						throw new NodeOperationError(this.getNode(), message, { itemIndex: i });
					validation.set(i, new Error(message));
				}
			}
		}
		for (let i = 0; i < items.length; i++) {
			try {
				const pairedItem = { item: i };
				if (operation === 'generateSpeech') {
					const invalid = validation.get(i);
					if (invalid) throw invalid;
					const script = scripts.get(i);
					if (!script) throw new NodeOperationError(this.getNode(), 'Missing script parameters.');
					results.push({ ...(await generate(this, script)), pairedItem });
				} else if (operation === 'downloadRecording') {
					results.push({
						...(await download(this, this.getNodeParameter('audioUrl', i))),
						pairedItem,
					});
				} else if (operation === 'listRecordings') {
					const search = String(
						(this.getNodeParameter('historyFilters', i, {}) as IDataObject).search ?? '',
					).trim();
					const limit = Number(this.getNodeParameter('limit', i, 50));
					if (!Number.isInteger(limit) || limit < 1 || limit > 50)
						throw new NodeOperationError(this.getNode(), 'Choose a limit between 1 and 50.');
					const history = await request(this, 'history', undefined, undefined, {
						per_page: limit,
						...(search ? { search } : {}),
					});
					if (!Array.isArray(history.data))
						throw new NodeOperationError(
							this.getNode(),
							'Unexpected response from TaskAGI history.',
						);
					for (const row of history.data as IDataObject[]) {
						if (validAudio(row?.audio_url))
							results.push({
								json: {
									id: row.id,
									voice: row.voice,
									created_at: row.created_at,
									audio_url: row.audio_url,
								},
								pairedItem,
							});
					}
				} else if (operation === 'listVoices') {
					catalog ??= voices(await request(this, 'voices'));
					const filters = this.getNodeParameter('filters', i, {}) as IDataObject;
					for (const voice of filterVoices(catalog, filters))
						results.push({ json: { ...voice }, pairedItem });
				} else if (operation === 'getUsage') {
					usage ??= await request(this, 'usage');
					results.push({ json: { ...usage }, pairedItem });
				} else {
					throw new NodeOperationError(this.getNode(), 'Choose a supported TaskAGI operation.');
				}
			} catch (error) {
				const message = error instanceof Error ? error.message : 'TaskAGI request failed.';
				if (!this.continueOnFail()) {
					throw new NodeOperationError(this.getNode(), message, { itemIndex: i });
				}
				results.push({ json: { error: message }, pairedItem: { item: i } });
			}
		}
		return [results];
	}
}
