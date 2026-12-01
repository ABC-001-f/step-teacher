# Autopilot (GitHub Actions)

The workflow [`.github/workflows/autopilot.yml`](../.github/workflows/autopilot.yml) makes
one lesson video on GitHub. Nobody has to be at a computer. Each run goes through these
steps:

1. **Choose a topic.** It takes the next line of [`topics.txt`](topics.txt). When that list
   is used up, Gemini suggests a new topic from the niche in [`config.json`](config.json).
2. **Write the script.** Gemini writes the lesson script, and the script is validated.
   - If Gemini returns an error (overloaded, rate limit, network), the run waits a little and
     sends the request again, with backoff.
   - If the script is invalid, Gemini gets the exact errors and is asked to fix them.
3. **Add narration** with free Microsoft Edge voices.
4. **Render** the MP4 at 1920x1080 with the Like & Subscribe animation.
5. **Make the YouTube extras:** a thumbnail, a Gemini-written title, description and tags,
   chapters and SRT subtitles.
6. **Save the result.** The files are kept as a workflow artifact for 14 days, and the run is
   recorded in [`history.json`](history.json).
7. **E-mail you** whether the run succeeded or failed.

Upload to YouTube is the next step. It is not connected yet.

## One-time setup

In the GitHub repository, go to **Settings → Secrets and variables → Actions → New repository
secret** and add:

| Secret | Value |
|---|---|
| `GEMINI_API_KEY` | your Gemini API key |
| `SMTP_SERVER` | `smtp.gmail.com` |
| `SMTP_PORT` | `465` |
| `SMTP_USERNAME` | the Gmail address that sends the e-mails |
| `SMTP_PASSWORD` | a Gmail **App Password**, not your normal password |
| `NOTIFY_EMAIL` | where to send notifications; for several addresses, separate them with commas |

To get a Gmail App Password:

1. Turn on 2-Step Verification on the Google account.
2. Go to <https://myaccount.google.com/apppasswords>.
3. Create a password named "Step Teacher".
4. Paste the 16-character code into `SMTP_PASSWORD`.

You can choose the Gemini model by adding a repository **variable** (not a secret) named
`GEMINI_MODEL`, for example `gemini-2.5-flash`. To give fallbacks, separate several models
with commas. The default order is `gemini-flash-latest`, then `gemini-2.5-flash`, then
`gemini-flash-lite-latest`.

## Running it

- **Automatically:** every day at 06:00 UTC. To change the time, edit the `cron:` line in the
  workflow. For example, `0 */8 * * *` makes three videos a day.
- **By hand:** open **Actions → Autopilot video → Run workflow**. You can type a topic or leave
  it empty.
- **To download the video:** open the run and look under **Artifacts**. The e-mail links to
  the run.

## Changing what gets made

- **`topics.txt`:** add topics, one per line. They are made from top to bottom.
- **`config.json`:** set the niche, audience level, aspect (`16:9`, `9:16` for Shorts, or
  `1:1`), extra notes for the AI, and the render size.

## Running it on your own PC

```powershell
cd backend
$env:GEMINI_API_KEY = "..."
..\.venv\Scripts\python -m app.autopilot --topic "Solve 2x + 4 = 10"
```

The output goes to `autopilot-out/`.

## Cost

GitHub Actions minutes are free and unlimited for public repositories. Private repositories
get 2,000 free minutes a month, and one video takes roughly 10–40 minutes depending on its
length. The free Gemini tier is enough for a few videos a day.
