# Record approved scripts from Google Sheets

Use [approved-scripts.json](approved-scripts.json) with [scripts.csv](scripts.csv). An editor marks a script Ready. The workflow saves the voiceover to Google Drive and returns a playable link to the same row. You decide when to run it.

**Requires self-hosted n8n.** If you see three question marks in the library preview, they represent **Generate speech**, **Download MP3** and **Retry download**. Install the TaskAGI community node before importing. The map below shows the main path and each branch. Open the [full-size image](../.github/assets/workflow.png) to read the numbered steps.

![Workflow map showing the 44 steps, decisions and recovery paths](../.github/assets/workflow.png)

## Set up a private test

1. [Install the community node](../README.md#install-on-self-hosted-n8n) `@taskagi/n8n-nodes-taskagi` version 0.2.0 on self-hosted n8n. The tested n8n release is 2.50.17. The template uses TaskAGI node version 1.1. Follow [Connect TaskAGI](../README.md#connect-taskagi) and use **Get Usage** in a separate node to check your TaskAGI test connection. New recordings can use Studio minutes. Confirm that the test account has access to the selected voice.
2. Download the [raw CSV](https://raw.githubusercontent.com/TaskAGI/n8n-nodes-taskagi/main/examples/scripts.csv). In a new private Google Sheet, choose **File → Import → Upload**. Check that the seven headers span A1 through G1. Format IDs as plain text and leave the seven columns in order. Use a new, private **My Drive** folder. Access to the MP3 follows folder permissions. This workflow never creates a public share.
3. Download the [raw JSON](https://raw.githubusercontent.com/TaskAGI/n8n-nodes-taskagi/main/examples/approved-scripts.json). Create a blank workflow in n8n and select **Import from File** from the menu. In **Batch settings**, enter just the values below. Save the workflow before running. Use one saved workflow per sheet and tab. Keep the same accounts, Google OAuth client, workflow and destination on retries.

| Setting | Where to find it |
| --- | --- |
| `sheetId` | The part of the sheet URL between `/spreadsheets/d/` and `/edit` |
| `tabId` | The digits after `gid=` for the tab you imported, often `0` |
| `folderId` | The part of the folder URL after `/folders/`, excluding query parameters |

4. Connect the credentials below. For self-hosted Google setup, follow [n8n’s Google OAuth2 guide](https://docs.n8n.io/integrations/builtin/credentials/google/oauth-single-service/). Enable the Sheets and Drive APIs. Both connections must have access to the test resources. For HTTP Request steps use the predefined Google credential shown in the node. Keep all keys in n8n's credential store.

| Credential | Steps |
| --- | --- |
| Google Sheets OAuth2 with edit access | Read scripts, Claim Ready row, Save checkpoint, Read saved row, Write back the link |
| Google Drive OAuth2 with folder read and write access | Check destination, Look for existing MP3, Get a Drive ID, Upload to Drive, Recover lost reply |
| TaskAGI API | Generate speech, Download MP3, Retry download |

5. Save again. Run the **whole workflow** from the manual trigger. Leave the sheet alone until the run ends. Use one run at a time. Sorting, editing, moving or deleting rows during execution can disrupt row matching. Restrict access to execution logs because they may contain script text and recording URLs.

## Check the live result

- **First run** — Expect one completed row. Open the link for `101-v1` and listen for “The ferry leaves at sunrise.” Confirm one `take-101-v1.mp3` in the folder, status **Done**, a populated checkpoint and a blank error. Confirm `102-v1` stays **Draft**.
- **Unchanged rerun** — Expect zero selected, one file in the folder and no new recording.
- **Link repair** — In the private test sheet only, save a copy of the first link. Clear just E2, set D2 back to **Ready** and leave G2 untouched. Run again. Expect the original link, `existingDriveFiles = 1`, no new recording and one file. Compare TaskAGI history and usage across the three runs.

## Prepare your own batch

| Column | What to enter |
| --- | --- |
| A · ID | Use a distinct text ID for each revision across the whole sheet, including drafts. Start with a letter or digit. Use up to 80 ASCII letters, digits, dots, hyphens, underscores or colons. IDs are checked for duplicates ignoring case. |
| B · Script | A plain text script of 1–2,000 characters. |
| C · Voice | A voice key from TaskAGI **List Voices**, such as `af_bella`. |
| D · Status | Start with **Draft**. Change to **Ready** when approved. The workflow uses **Processing**, **Done** and **Failed**. |
| E · Audio link | Leave blank for a new take. A populated link excludes the row. |
| F · Error | Leave blank. Check this cell for a failed row. |
| G · Checkpoint | Leave blank for a new take. Preserve the saved Drive file ID, revision fingerprint and time on every retry. |

Set **Status** to exactly `Ready` for up to ten unlinked rows at once. Use a literal status value and avoid formulas in the control columns. More than ten stops the run before generation. Each approved row is claimed by changing its Ready cell to Processing. The workflow reserves a Drive file ID and verifies the row again before requesting speech. A single failed transfer can leave other rows free to finish.

## Recover an interrupted run

Open **Batch report** on the completed output of **One script**. It gives totals, row numbers, links and actions. Drafts and linked rows are excluded. Skipped rows lost their claim. The delivery counts describe completed sheet updates. Use TaskAGI history and usage to check actual generation and minutes.

| What happened | What to do |
| --- | --- |
| Download or upload interrupted | The workflow retries the download once. Upload attempts reuse the reserved file ID. A missing reply triggers a lookup. If the row still failed, check the error, correct the connection and set only that row back to **Ready** after the run ends. |
| Link update failed or row stayed **Processing** | Confirm the execution has stopped and inspect Drive and the report. If the link is missing, retain the checkpoint and reset the status to **Ready**. A verified matching MP3 restores the link without generating speech. |
| Duplicate ID or conflicting file | Inspect the report. Ambiguous IDs stay unchanged. The workflow never overwrites a conflicting file. Check the folder and the revision before continuing. |
| Retry window expired | Check Drive and TaskAGI **List Recordings**. Retrieve an existing MP3 with **Download Recording**. Only authorize a new take if needed. |
| New script or voice | Add a new row with a fresh ID such as `101-v2` and leave E through G empty. |

TaskAGI protects identical keyed requests for 24 hours on the same account. This workflow stops asking for speech after 23 hours and 55 minutes from reservation, leaving a five-minute margin. A verified Drive file can still restore the link later. Changing accounts, removing a checkpoint, copying a workflow or reusing an ID across sheets can defeat recovery or cause a conflict.

## Reproduce the offline checks

From the connector repository with Node.js 24 and Docker available, run the following commands. The test-only Nock dependency stays outside the published package.

```sh
npm ci --ignore-scripts
npm test
npm run lint
npm install --prefix test/workflow --ignore-scripts --no-save --package-lock=false nock@14.0.17
node test/workflow/run.cjs
```

The test runner starts a disposable n8n 2.50.17 container with external networking disabled. It uses synthetic credentials and simulated service replies. Use the private checks above to verify actual OAuth scopes, Drive behavior and audio playback.
