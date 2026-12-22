# TaskAGI for n8n

[![Check connector](https://github.com/TaskAGI/n8n-nodes-taskagi/actions/workflows/ci.yml/badge.svg)](https://github.com/TaskAGI/n8n-nodes-taskagi/actions/workflows/ci.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Turn scripts into MP3 voiceovers in n8n. Choose a voice from your [TaskAGI](https://taskagi.net) account, send the file to another node, or pass the audio link to the next step.

## Install on self-hosted n8n

1. As an owner or admin, open **Instance settings → Community nodes** and select **Install**.
2. Enter [`@taskagi/n8n-nodes-taskagi`](https://www.npmjs.com/package/@taskagi/n8n-nodes-taskagi) as the npm package name.
3. Review the [community node risks](https://docs.n8n.io/integrations/community-nodes/risks/). If you accept them, confirm and select **Install**.
4. Search for **TaskAGI** in the node picker. Follow [Connect TaskAGI](#connect-taskagi) to check your credential.

This is a community node from TaskAGI. It has yet to be verified by n8n. If your instance only allows verified nodes, use the [HTTP request guide](https://taskagi.net/integrations/n8n).

## Operations

| Operation | Output |
| --- | --- |
| **Generate Speech** | One item per script with `audio_url`, `voice` and `format`. File mode also returns an MP3 in `binary.data`. |
| **List Voices** | One item per voice or clone language, with a usable `voice` key, display name, group and language. |
| **Get Usage** | Plan and speech usage, including `remaining_minutes`. |

## Run locally

Use Node.js 24, npm and a running Docker engine. The development server uses port 5678 by default.

```sh
git clone https://github.com/TaskAGI/n8n-nodes-taskagi.git
cd n8n-nodes-taskagi
npm ci --ignore-scripts
npm run dev
```

Open the editor URL printed by the CLI. If port 5678 is already occupied, use `npm run dev -- --n8n-url http://localhost:5688` instead.

## Connect TaskAGI

1. Create an API key in [TaskAGI Studio](https://taskagi.net/service/hypervoice/studio/api) using an account with API access.
2. Add a **TaskAGI** node and choose **Get Usage**.
3. Create a **TaskAGI API** credential. Paste the complete Studio key, including the numeric prefix and the `|` separator. Leave out the `Bearer` prefix. An n8n management key cannot authenticate to TaskAGI.
4. Save and execute the node. This reads your usage without generating speech.

Keep the key in the n8n credential store. Treat generated audio URLs as shareable links.

## Make one voiceover

**Manual Trigger → TaskAGI (Generate Speech) → Google Drive (Upload)**

1. Connect a Manual Trigger directly to a TaskAGI node. Select your saved credential and **Generate Speech**.
2. Enter “Welcome to the weekly product update.” in **Text**. Pick a voice from the dropdown and leave **Speed** at 1.
3. Choose **MP3 File and URL** and run the node. Play the file from the binary output.
4. Optionally connect Google Drive, choose **Upload**, set **Input Data Field Name** to `data` and select a destination folder.

For a batch, send one approved script per item and set **Text** to `{{ $json.script }}`. Each valid item makes a separate speech request and may use plan minutes. **List Voices** returns many items. Filter it to one voice before connecting it to **Generate Speech**.

## Options and recovery

- **Text** accepts 1 to 5,000 characters per item.
- **Voice Name or ID** accepts a dropdown choice or an expression such as `{{ $json.voice }}`. Use the exact key from **List Voices** for library voices, free voices and saved clones.
- **Speed** ranges from 0.5 to 2. Cloned voices keep their original speed.
- **URL Only** skips downloading the MP3. The next node can read `{{ $json.audio_url }}`.
- If a download fails or generation times out, check your TaskAGI history before retrying. Repeating a completed generation can use additional minutes.

## Development

Run `npm test` to compile and test with simulated responses, then `npm run lint` and `npm pack`. Tests require no live keys. The node uses the [TaskAGI v5 API](https://taskagi.net/documentation).

[Report an issue](https://github.com/TaskAGI/n8n-nodes-taskagi/issues) with your n8n version, the operation and a minimal example. Remove keys, private scripts and audio links.

[MIT License](LICENSE)
