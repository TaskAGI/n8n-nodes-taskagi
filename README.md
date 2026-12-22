# TaskAGI for n8n

[![Check connector](https://github.com/TaskAGI/n8n-nodes-taskagi/actions/workflows/ci.yml/badge.svg)](https://github.com/TaskAGI/n8n-nodes-taskagi/actions/workflows/ci.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Turn scripts into MP3 voiceovers in n8n. Choose a voice from your [TaskAGI](https://taskagi.net) account, send the file to another node, or pass the audio link to the next step.

**0.2.0 development preview** · Script IDs require the keyed TaskAGI API endpoint. Keep using the released package for production until the endpoint and this version are available. The node never falls back to an unprotected request when a script ID is supplied.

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
| **List Voices** | One item per voice or clone language, with its key, group, language, category, gender and direction support. Public sample links appear as `preview_url` where available. Clone samples stay private. |
| **Get Usage** | Plan and speech usage, including `remaining_minutes`. |
| **List Recordings** | Search recent history by script or voice. Returns MP3 URLs, timestamps, voice names and IDs without transcript text. |
| **Download Recording** | Download a TaskAGI MP3 URL into `binary.data` without generating speech. |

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

## Run a batch of approved scripts

[Download the workflow](https://github.com/TaskAGI/n8n-nodes-taskagi/blob/main/examples/approved-scripts.json) and [sample spreadsheet](https://github.com/TaskAGI/n8n-nodes-taskagi/blob/main/examples/scripts.csv) for the native node. Save the imported workflow before running. Connect both Google Sheets steps to the same sheet, choose a private Drive folder and select a TaskAGI API credential. The manual workflow reads rows marked **Ready** with no audio link. Start with row 101-v1 and leave 102-v1 in Draft. Check the file and Done status. A second run with no edits should produce no new files.

New Generate Speech nodes start with **Maximum Scripts** set to 1. Raise it deliberately for a batch of up to 100 inputs. The example permits 10. Choose **Additional Options → Script ID** and map one stable ID per script revision, for example `{{ $workflow.id + ':' + $json.ID }}`. Use 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. Avoid row positions and timestamps. Change the ID for a new take. Multiple items from **List Voices** can create multiple recordings, so narrow your filters before generating.

New batches require distinct script IDs. Existing version 1 workflows keep their single-script and ordinary batch behavior. Add IDs or replace the speech step with version 1.1 to protect retries. A single request without an ID may spend minutes again if repeated.

### Retry an interrupted run

Within 24 hours of the first keyed request, rerun with the same account, script ID, text, voice, delivery and speed. A completed take returns `replayed: true`. A changed request with the same ID stops. An uncertain or running request stays reserved, so check your history before creating a new ID. After 24 hours the ID can generate another recording.

**List Recordings → Download Recording** lets you retrieve a previous MP3. Filter to the matching item, then set **Audio URL** to `{{ $json.audio_url }}`. If you enable **Continue** on the regular output, route items with `download_failed` to this operation. Only a successful file output includes binary data. Check Drive before retrying an interrupted upload or write-back. Script IDs prevent repeat speech generation within the window, but another Drive upload can still create a duplicate file.

## Options and recovery

- **Text** accepts 1 to 5,000 characters per item.
- **Voice Name or ID** accepts a dropdown choice or an expression such as `{{ $json.voice }}`. Use the exact key from **List Voices** for library voices, free voices and saved clones.
- **List Voices** supports name, language, category, gender, group and direction filters. Choose **Directable Only** before setting **Additional Options → Delivery** to Angry, Fearful, Happy, Sad or Surprised. The direction tag counts toward the character limit. **As Written** leaves your text unchanged.
- **Speed** ranges from 0.5 to 2. Cloned voices keep their original speed.
- **URL Only** skips downloading the MP3. The next node can read `{{ $json.audio_url }}`.
- If a download fails or generation times out, check your TaskAGI history before retrying. Repeating a completed generation can use additional minutes.

## Development

Run `npm test` to compile and test with simulated responses, then `npm run lint` and `npm pack`. Tests require no live keys. The node uses the [TaskAGI v5 API](https://taskagi.net/documentation).

[Report an issue](https://github.com/TaskAGI/n8n-nodes-taskagi/issues) with your n8n version, the operation and a minimal example. Remove keys, private scripts and audio links.

[MIT License](LICENSE)
