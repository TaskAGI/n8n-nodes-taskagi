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
import { request, voices, generate } from './speech';

export class TaskAgi implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'TaskAGI',
		name: 'taskAgi',
		icon: { light: 'file:taskagi.svg', dark: 'file:taskagi.dark.svg' },
		usableAsTool: true,
		group: ['transform'],
		version: 1,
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
		],
	};

	methods = {
		loadOptions: {
			async getVoices(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				return voices(await request(this, 'voices')).map((v) => ({
					name: v.name + ' · ' + v.group + (v.language ? ' · ' + v.language : ''),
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
		for (let i = 0; i < items.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i);
				const pairedItem = { item: i };
				if (operation === 'generateSpeech') {
					results.push({ ...(await generate(this, i)), pairedItem });
				} else if (operation === 'listVoices') {
					catalog ??= voices(await request(this, 'voices'));
					for (const voice of catalog) results.push({ json: { ...voice }, pairedItem });
				} else if (operation === 'getUsage') {
					usage ??= await request(this, 'usage');
					results.push({ json: { ...usage }, pairedItem });
				} else {
					throw new NodeOperationError(
						this.getNode(),
						'Choose a supported TaskAGI operation.',
					);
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
