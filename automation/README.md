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
7. **Make 2 Shorts** from the same lesson (see "Shorts" below), each linking to the video.
8. **Save the result.** A file is kept on GitHub (as a workflow artifact, for 3 days) only when
   it did *not* reach YouTube; posted videos and Shorts take no GitHub storage. The run is
   recorded in [`history.json`](history.json).
9. **E-mail you** whether the run succeeded or failed, with the links of the video and both Shorts.

## Shorts

After the main video is on YouTube, each run makes `shorts.count` (2) vertical Shorts
(1080x1920, about 50–75 s) from the same lesson. Each is a complete mini-lesson, not an advert:

- **Short 1, one idea explained:** the question students really ask, the idea, why it works,
  and a worked example.
- **Short 2, one exam question solved:** step by step, plus the mistake students usually make.

Each Short ends with a practice question for the comments. The channel is mentioned only in
the last few seconds.

To reach the main video:

- A **"▶ FULL LESSON on Step Teacher"** ribbon slides in at the top over the last 8 seconds.
- The narration ends with one short line about the full lesson on Step Teacher.
- The **first line of the description** is `▶ Full lesson, every step explained: <main video URL>`.

The writing is big and bold for a phone screen (fontSize 100–130, thick strokes), inside a safe
area that YouTube's buttons and title do not cover.

Things to know:

- **Links in Shorts are not clickable.** YouTube does not make links in Shorts descriptions or
  comments clickable, even in a pinned comment. To get a clickable button, set each Short's
  **Related video** to the main video. The YouTube API cannot set it (or pin comments), so the
  run e-mail gives a direct YouTube Studio link for each Short: open it, choose the main video
  under **Related video**, and click **Save** (about 20 seconds each).
- **Scheduled release:** Short 1 goes public 2 hours after the main video and Short 2 after 4 hours
  (`"publishDelayHours": [2, 4]`; `[]` posts them at once). They are uploaded right away as
  scheduled videos, so the run does not wait. If YouTube does not keep the publish time
  (apps it has not audited can only upload private videos), the e-mail says so, and you can
  publish the Short in YouTube Studio.
- **Shorts that fail do not fail the run.** A failed Short is listed in the e-mail. If it was
  rendered, its MP4 is kept as the `lesson-shorts-N` artifact for 3 days.
- **No Shorts without a main video.** If the main upload fails, no Shorts are made, because
  there would be nothing to link to.
- **Settings:** `automation/config.json` → `"shorts"`. Set `"enabled": false` to stop making
  Shorts. `"count"` sets how many Shorts each run makes, and `"ribbon"` sets the ribbon text.
  When you run the workflow by hand, you can untick **shorts**.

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
- **Upload limit:** the free API quota is 10,000 units a day, and one upload costs 1,600. Two runs
  of 1 video + 2 Shorts use about 9,800 units, almost all of it. A manual run on the same day,
  or a re-run, can hit the limit (`quotaExceeded`). The quota resets at midnight Pacific time
  (08:00 UTC). If you need more, request a higher quota in Google Cloud (free, takes a few days).
- **If the upload fails:** you get a failure e-mail, and the video can still be downloaded
  from the run. That topic is not made again.

## Running it

- **Automatically:** two slots a day; their times and topics follow the season (`config.json` ->
  `schedule`, with matching cron lines in the workflow):
  - **JAMB season, December-March:** slots at 11:07 and 16:07 UTC. Slot 1 is all JAMB/WAEC
    (English, Maths, Physics, Chemistry, Biology, Government, Economics, Literature, Commerce);
    slot 2 is mostly JAMB with some US courses. Videos go public about 4:30 pm and 9:30 pm in Nigeria.
  - **US season, April-November:** slots at 16:07 and 22:07 UTC, mostly US courses (JAMB lessons
    continue now and then in slot 1 until they are finished). Videos go public about 3:30 pm and
    9:30 pm in New York.

  The main video is uploaded as scheduled and goes public 3 hours after the upload
  (`youtube.publishDelayHours`), the Shorts 1 and 2 hours after that (`shorts.publishDelayHours`).
  Each slot has its own rotation of streams (`automation/scheme/<stream>/`); streams it does not
  list are used only when its own are finished, and `scheme.paused` streams never.
  1 video + 2 Shorts each time, so 6 uploads a day. GitHub often starts scheduled runs late
  (sometimes by hours) or skips them, so each slot also has two backup triggers, 2 and 4 hours
  later. `automation/gate.py` lets only one of them make a video: a scheduled run is skipped if a
  video of the same slot already reached YouTube, or if 2 already did in the current YouTube
  quota day (which resets at midnight Pacific time). A run that failed before its video reached
  YouTube does not count, so the next backup tries again, except when Gemini was the cause (daily
  limit or outage): then the autopilot waits until the next day (midnight Pacific time). Manual runs always run (and count).
  More slots a day would go over the YouTube upload quota.
- **Slot timer:** GitHub's cron can miss a whole slot, so `.github/workflows/slot-timer.yml` also checks
  every 30 minutes and starts the autopilot if the slot has no video (at most 3 runs per slot). It needs
  an environment called `slot-timer` with a 30-minute wait timer (**Settings → Environments**). To stop
  it, disable **Slot timer** in the Actions tab; to restart it, enable it and click **Run workflow**.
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
get 2,000 free minutes a month. A run takes roughly 15–25 minutes for the video plus about 5–10
for the two Shorts. Two runs a day come to roughly 1,500–2,000 minutes a month, close to the
free limit. The free Gemini tier is enough for a few videos a day.
