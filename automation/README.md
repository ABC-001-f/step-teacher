# Autopilot (GitHub Actions)

The workflow [`.github/workflows/autopilot.yml`](../.github/workflows/autopilot.yml) makes
one lesson video on GitHub. Nobody has to be at a computer. Each run goes through these
steps:

1. **Choose a topic.** One-off topics in [`topics.txt`](topics.txt) go first. Then comes the
   scheme of work in [`scheme/`](scheme/) (see "Scheme of work" below). If both are used up,
   Gemini suggests a topic from the niche in [`config.json`](config.json).
2. **Write the script.** Gemini writes the lesson script, and the script is validated.
   - If Gemini returns an error (overloaded, rate limit, network), the run waits a little and
     sends the request again, with backoff.
   - If the script is invalid, Gemini gets the exact errors and is asked to fix them.
3. **Add narration** with free Microsoft Edge voices.
4. **Render** the MP4 at 1920x1080 with the Like & Subscribe animation.
   - **Visual check:** still frames of every full board go to Gemini in one request. Gemini
     looks for overlapping or cut-off text, broken maths and wrong working. Scenes with major
     problems are rewritten and the video is rendered once more. If the check fails, the
     first video is kept. Turn it off with `frameCheck.enabled` in `config.json`.
5. **Make the YouTube extras:** a thumbnail, a Gemini-written title, description and tags,
   chapters and SRT subtitles.
6. **Upload to YouTube** with the title, description, tags and thumbnail. It checks first
   that it is uploading to the channel in `config.json`.
7. **Save the result.** The files are kept as a workflow artifact for 14 days, and the run is
   recorded in [`history.json`](history.json).
8. **E-mail you** whether the run succeeded or failed.

## Scheme of work

Each course is one text file in `scheme/<stream>/`. The header lines are `# title:`,
`# level:`, `# equivalents:` (the matching class in each country), `# exams:` and
`# playlist:`. After the header comes one lesson topic per line. Other `#` lines and blank
lines are ignored.

- Each run moves on to the next stream in `scheme.rotation` in `config.json` (junior maths →
  physics → senior maths → chemistry → advanced maths → computing → university maths →
  university physics → university chemistry).
- Inside a stream, courses go in file-name order and lessons go top to bottom.
- A lesson that is made is never repeated. A lesson that fails twice is skipped.
- Every video is added to its course's YouTube playlist, named by `# playlist:`. The playlist
  is created the first time it is needed.
- To add a course, create a new file. To reorder lessons, move lines.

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
| `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, `YOUTUBE_REFRESH_TOKEN` | see "YouTube upload setup" below |

To get a Gmail App Password:

1. Turn on 2-Step Verification on the Google account.
2. Go to <https://myaccount.google.com/apppasswords>.
3. Create a password named "Step Teacher".
4. Paste the 16-character code into `SMTP_PASSWORD`.

You can choose the Gemini model by adding a repository **variable** (not a secret) named
`GEMINI_MODEL`, for example `gemini-2.5-flash`. To give fallbacks, separate several models
with commas. The default order is `gemini-flash-latest`, then `gemini-2.5-flash`, then
`gemini-flash-lite-latest`.

## YouTube upload setup (one time, about 10 minutes)

YouTube only accepts uploads from an app you have approved with your Google account. You
create that app once, for free, in Google Cloud.

### 1. Create the Google Cloud app

1. Go to <https://console.cloud.google.com/> and sign in with the Google account that owns
   the channel.
2. At the top, open the project picker, choose **New project**, name it `Step Teacher`, and
   click **Create**. Make sure the new project is selected.
3. Go to **APIs & Services → Library**, search for **YouTube Data API v3**, and click
   **Enable**.
4. Go to **APIs & Services → OAuth consent screen** (called **Google Auth Platform** in newer
   consoles):
   - App name: `Step Teacher`. User support and developer e-mail: your e-mail.
   - Audience / user type: **External**.
   - Under **Test users**, add your own Google e-mail.
5. Go to **Clients** (or **Credentials → Create credentials → OAuth client ID**):
   - Application type: **Desktop app**. Name: `Step Teacher autopilot`.
   - Click **Create**, then **Download JSON**, and save it, for example as
     `client_secret.json` in your Downloads folder.
6. **Important:** go back to the **Audience** page (or the consent screen) and click
   **Publish app** to move it to **In production**.
   - While the app stays in "Testing", Google expires the sign-in after 7 days, and the
     uploads would stop.
   - You do *not* need Google's verification for your own channel. You will only see an
     "unverified app" warning when you sign in.

### 2. Get the refresh token on your PC

```powershell
python automation\youtube_auth.py "$env:USERPROFILE\Downloads\client_secret.json"
```

1. A browser window opens. Pick your account, and then the **Step Teacher channel**, if
   Google asks which channel or brand account to use.
2. On the "Google hasn't verified this app" page, click **Advanced → Go to Step Teacher**,
   then **Continue / Allow**.
3. The terminal prints the channel name and ID. Check that the ID is
   `UCl6XE6ZkFexz1RDQ9YaMhfg`.
4. The terminal also prints three values. Add each one as a repository secret:
   `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET` and `YOUTUBE_REFRESH_TOKEN`.

Never commit `client_secret.json` or the token, and delete the JSON file when you are done.

### 3. Things to know

- **Videos may arrive as private at first.** YouTube locks uploads from apps it has not
  audited to *private*. The e-mail tells you when that happened, and you can publish the
  video in YouTube Studio with one click. To get automatic public uploads, request an audit
  with the YouTube API Services audit form at
  <https://support.google.com/youtube/contact/yt_api_form>. It is free and takes a few
  weeks.
- **Custom thumbnails** need a phone-verified channel. In YouTube Studio, go to **Settings →
  Channel → Feature eligibility**.
- **Settings:** `automation/config.json` → `"youtube"` sets privacy (`public`, `unlisted` or
  `private`), category (27 = Education), made-for-kids, tags, the description footer and an
  optional `playlistId`. Set `"enabled": false` to stop uploading.
- **Upload limit:** the free API quota allows about 6 uploads a day.
- **If the upload fails:** you get a failure e-mail, and the video can still be downloaded
  from the run. That topic is not made again.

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
