import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class TaskAgiApi implements ICredentialType {
	name = 'taskAgiApi';
	displayName = 'TaskAGI API';
	documentationUrl = 'https://taskagi.net/service/hypervoice/studio/api';
	icon = {
		light: 'file:../nodes/TaskAgi/taskagi.svg',
		dark: 'file:../nodes/TaskAgi/taskagi.dark.svg',
	} as const;

	properties: INodeProperties[] = [
		{
			displayName: 'TaskAGI Studio API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			hint: 'Use <a href="https://taskagi.net/service/hypervoice/studio/api" target="_blank">TaskAGI Studio → New key</a>. Include the number and | before the secret. An n8n API key cannot connect to TaskAGI.',
			description: 'Paste the key created in TaskAGI Studio without the Bearer prefix',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '={{ $credentials.apiKey.trim().match(/^[0-9]+[|][^|\\s]+$/) ? "Bearer " + $credentials.apiKey.trim() : "" }}',
				Accept: 'application/json',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: { method: 'GET', baseURL: 'https://taskagi.net/api/hypervoice/v5', url: '/usage' },
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message: 'Enter the full key from TaskAGI Studio → New key, including the number and |. Remove any Bearer prefix.',
				},
			},
		],
	};
}
