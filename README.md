# MyOrbit

MyOrbit is a local web app for keeping track of your professional network, keeping it up, and growing it.

## Run it

Open `index.html` in your browser. There's no install, build step, or server.

## Features

- **One line per person**: when the next touchpoint is due, name and role, location, level of connection (1–5), relationship, goal (Build/Maintain), and tags. Click a tag to filter by it.
- **Multiple jobs and student orgs**: Work (job title + company) and Student organizations (org + leadership position) are repeating rows, up to 3 of each. When you fill one in, a new empty row appears, which covers professors who also run a business or students in several orgs. The list shows the first role plus `+N`; hover to see all of them.
- **Touchpoint tracking**: the next touchpoint date is last touch + desired frequency. Rows are sorted with overdue first.
- **Touchpoint log**: The check button (Log a touchpoint) asks what it was (Coffee chat, Lunch, Text, …), the date, and notes on what you learned. Each touchpoint shows on the person's timeline (open their profile with the pencil), where you can delete it. Tick "Also add to profile notes" for lasting facts. Touchpoint notes feed into AI ideas and drafts, e.g. "likes donuts on Sundays" can become "bring donuts to the next coffee chat".
- **Potential connections**: a second tab for people you just met or want to meet, with where you met, the date met, your ask, and a Contact by date.
  - **Log outreach** (the check button, or Alt+Enter in the command menu) records an email, LinkedIn message, text or call and sets a follow-up date, 1 week later by default. Email and today are already filled in, so logging an email is just Enter. The interval you pick is remembered for that person.
  - **Status** shows where each person stands: "Not contacted" with the Contact by date, or "Emailed Dec 16 · 2 attempts" with the follow-up date. Overdue, the filter and the Contact by sort use whichever date applies.
  - **Move to network** is for when you've actually met: it asks what the meeting was, logs it as their first network touchpoint, and starts a Quarterly schedule you can change. Their outreach stays on the timeline.
- **Build vs. Maintain**: each person has a goal, and it changes what kinds of ideas you get.
- **AI ideas** (the light bulb): Claude suggests 5 touchpoint ideas based on the person's role, location, relationship, level, interests, notes, and past touchpoints. Pick one, or skip ideas and type what you want to write.
- **Find real options**: when you pick an in-person idea (or type a plan of your own), Claude can search the web for real events or places that fit, like a brass concert for a friend who plays trombone. It searches near the locations in your and their profiles over the next 6 weeks (about 2–4 searches) and shows 2–4 options with date, place, price and a link. Click one, and the draft mentions it. It only searches when you click, so it doesn't use tokens otherwise.
- **AI drafts**: if you already know what you want, type it under **What do you want to write?** (e.g. "LinkedIn comment on her post about research commercialization") and press Enter. Otherwise pick a suggested idea. Either way you get a short message you can edit.
  - **Context**: paste their post, a transcript or an article, and ideas and drafts react to a specific point in it. Over 3,000 words it shows what the length adds to the cost. Over about 12,000 words only the start and end are sent, and it tells you.
  - **Redraft** sends your earlier drafts back and asks for a different angle. Add one line of feedback to steer it. The arrows flip between versions, and your edits to each one are kept.
  - **Show 3 angles** gets three different takes in one request.
  - Context, what you typed and your drafts are kept per person until you reload the page. They're never saved or exported.
  - The long parts of a request are cached for 5 minutes, so redrafting doesn't pay full price to read a transcript again.
- **Greetings and logging**: a draft opens with "Good morning", "Good afternoon" or "Good evening" based on your computer's clock, except LinkedIn comments, which have no greeting. Clicking **Log as sent** logs the touchpoint, or an outreach for a potential connection. Once you've contacted a potential connection, ideas and drafts become follow-ups.
- **Writing examples**: in Settings → Writing style, add messages you've actually sent for each tone (Friendly / Professional / Casual), one card per example. Drafts copy your voice, length and formatting, not the content. In the ideas dialog, **Example messages for this draft** overrides the defaults for that one message (separate several there with a `---` line). Examples saved by older versions as one `---`-separated block are split into cards automatically.
- **Goal relevance sort**: set a **Current goal** in Settings (e.g. "Summer 2027 internship in nuclear detection"), choose *Sort → Goal relevance*, and click **Rank**. Claude scores everyone 0–100 in one request (60 people per request) and gives a one-line reason, shown under each name. Names, emails and phone numbers aren't sent. Scores are saved in the browser, so later clicks only rank new or edited people. Changing the goal starts over.
- **Scan business card**: in a person's form, choose **Autofill → Scan business card** to open a live camera, hold the card in the frame, and click **Capture** (or press Space). It works with your laptop webcam or a phone: for an iPhone, install [Camo](https://reincubate.com/camo/) on the phone and Camo Studio on the laptop; for Android, link the phone with Phone Link on Windows 11 and turn on "Use as a connected camera" (Settings → Bluetooth & devices → Mobile devices). A connected phone is picked automatically the first time, and whichever camera you choose is remembered. Claude reads the photo (less than 1¢ per card with Haiku), and you choose what to fill in, the same as with LinkedIn PDFs. For a potential connection, it also offers today as the date met. **Choose photo…** or pasting an image works too.
- **Fill from LinkedIn PDF**: on someone's LinkedIn profile, click More (the ⋯ next to Message) → Save to PDF, then choose **Autofill → From LinkedIn PDF** in their profile form here. The PDF is read in your browser, and nothing is sent anywhere or uses the API. A preview lets you pick what to fill in: name, location, email, phone, profile URL, up to 3 work roles, student details from a degree still in progress, and a notes summary (headline, top skills, about, earlier roles). Fields that already have something are unticked, and nothing is saved until you click Save.
- **Resume**: in Settings → Resume, upload a PDF or .txt (the text is extracted in your browser) or paste it in, then trim it if needed. It's sent only for professional and peer contacts, never for friends. Ideas can use real overlap (your detector research and a nuclear engineering professor), and a draft mentions at most one relevant item. It's capped at about 1,500 tokens per request and is included in JSON exports.
- **Command menu**: press **Ctrl+K** (⌘K on a Mac) to find anyone by name, company, city or tag, or to run an action. Enter opens their profile, Ctrl+Enter opens ideas & drafts, and Alt+Enter logs a touchpoint (an outreach for a potential connection). With nothing typed it lists who's overdue, in both tabs. `/` jumps to search and `N` adds a person.
- **Copy prompt**: without an API key, every AI step can be copied as a prompt to paste into claude.ai. The buttons hide once a key is saved.
- **Local storage + Export/Import**: data lives in your browser's localStorage. The **⋯** menu next to Settings has Export, which saves a JSON backup, and Import, which can merge it into or replace your current data. Your API key is never exported.

Keyboard: `/` jumps to search, `n` adds a person.

## AI setup (optional)

Open Settings (the gear) → AI, paste a Claude API key from console.anthropic.com, and click **Save key** (it checks the key right away; **Test key** checks it again later). There are two model choices: **Drafting model** for ideas and drafts (Sonnet 5.5 by default) and **Everything else** for goal ranking, business cards and finding real options (Haiku 5.5 by default). Fill in **Profile** so ideas and drafts sound like you. Settings save as you type; only the API key has its own Save button. For example, your location decides whether in-person ideas make sense.

**Web search** (for Find real options) is on by default for Anthropic API organizations. If you get a "web search is turned off" error, an admin can turn it on in the [Claude Console](https://platform.claude.com/settings/capabilities) under Settings → Capabilities. Each search costs $0.01, plus tokens for the pages it reads, so a typical search click costs a few cents.

The key stays in this browser and is sent only to `api.anthropic.com`. The Anthropic SDK is loaded from jsDelivr the first time you use an AI feature.

## Customizing the suggestions

The rules for choosing ideas (coffee chats for mid-level senior contacts, lunch or sports with peers, quick emails/articles/LinkedIn comments for maintaining, etc.) are plain text in `PLAYBOOK` in [js/prompts.js](js/prompts.js). Edit them to match how you network.

## Files

| File | Purpose |
|---|---|
| `index.html` | Layout and dialogs |
| `css/styles.css` | Design tokens (colors, type, spacing, radii, motion) and all styles |
| `fonts/` | Inter, bundled so it works offline (SIL Open Font License) |
| `js/store.js` | localStorage, import/export, due-date math |
| `js/prompts.js` | Playbook and prompt builders (shared by AI and Copy prompt) |
| `js/ai.js` | Claude API calls (structured JSON output) |
| `js/icons.js` | The app's icon set |
| `js/app.js` | UI logic |

> Tip: export a backup now and then. Clearing your browser data deletes localStorage.
