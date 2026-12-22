<p align="center"><img src="docs/iterleaf.svg" width="104" alt="Iterleaf"></p>
<h1 align="center">Iterleaf</h1>
<p align="center"><b>Learn. Reflect. Evolve.</b></p>
<p align="center"><b>English</b> · <a href="README.ko.md">한국어</a></p>

> **Iterleaf Agent — LangChain Deep Agents 해커톤 제출본.** 심사용 안내(소개·구조·설치·시연·평가 결과·한계)는 **[README.ko.md](README.ko.md)**, 제출 설명서는 **[docs/submission/설명서.pdf](docs/submission/설명서.pdf)**(A4 10쪽)에 있습니다.
>
> *Not a planner that writes your schedule, but an agent that understands where your studying stands and steps in first, only when it helps.* It notices exam-time shortages, new materials and repeated mistakes on its own, reads the notice, wrong answers, study log and your requests (Deep Agents read tools), decides whether to speak at all, and proposes what to drop for this exam or what to review. It separates progress from achievement: a unit can be 100% studied yet still weak in quiz accuracy, and this was evaluated on the developer's own exam-period records (1,178 quiz answers), replayed day by day and kept local. Nothing changes until you approve (`interrupt_on`), and every decision is logged.
>
> The install command and online demo further below are the **original Iterleaf app without the agent**.
>
> Quick start (no API key needed): `npm ci && npm run agent:setup && npm run demo` → http://127.0.0.1:3100 → **Agent** → **개발자·시연 모드** → **데모 데이터 불러오기**. Real LLM: put `ANTHROPIC_API_KEY` (Claude Haiku) or `GROQ_API_KEY` in `agent/.env`, then pick the model in the Agent settings; Groq also needs `ITERLEAF_ALLOW_GROQ=1 npm run demo`.

<br>

<h2 align="center">Everyone learns<br>at their own pace.</h2>

<p align="center">From planning to understanding, tracking and review.<br>One space that grows with the way you learn.</p>

<p align="center"><a href="#getting-started-mac"><img src="docs/brand/start-en.svg" height="60" alt="Get Iterleaf"></a> <a href="https://t2easure.github.io/Iterleaf/?lang=en"><img src="docs/brand/demo-en.svg" height="60" alt="Try it online"></a></p>

<p align="center"><a href="https://t2easure.github.io/Iterleaf/?lang=en"><img src="docs/screenshots/tour-en.gif" width="880" alt="Iterleaf tour: today, exam rail, schedule, subjects, study log, ask about a subject"></a></p>

<table align="center">
<tr>
<td align="center" width="260"><img src="docs/brand/plan.svg" width="34" alt=""><br><b>Plan</b><br><sub>A plan that fits you</sub></td>
<td align="center" width="260"><img src="docs/brand/reflect.svg" width="34" alt=""><br><b>Reflect</b><br><sub>Study to understand</sub></td>
<td align="center" width="260"><img src="docs/brand/evolve.svg" width="34" alt=""><br><b>Evolve</b><br><sub>Learning that adapts</sub></td>
</tr>
</table>

<br>

Some days you get further than planned. Other days a single page takes hours to understand.

That isn't a failed plan. It's proof that you are learning.

Iterleaf records how you study, learns from it, and changes with you. Plans, materials, notes, questions and review: every scattered moment of studying, connected in one place.

**Instead of you keeping up with the plan, the plan keeps up with you.**

## Why Iterleaf?

### Why does studying take so many tools?

The schedule lives in a calendar, slides in a folder, notes in a notes app, and questions in an AI chat.

Studying is one process, but the tools are disconnected. What you learned today, what you still don't get, and what to study tomorrow are left for you to piece together.

Iterleaf started from that frustration.

A single study space where planning and doing, understanding and review are connected, and today's learning shapes tomorrow's plan.

**Not another study tool, but a different way of studying.**

<br>

## Tour

### Today
- **Continue studying:** reopens the material you were reading at the page you left off, and starts the timer if that subject is on today's plan.
- **Today's tasks:** check one off to log today's share; progress goes up and the rest of the schedule is rebuilt. You can also log the exact hours or pages.
- **Timer and focus mode:** start with one click and log when you stop. Focus mode (F) clears the screen; Space pauses and resumes.
- **Adjust plan:** every way to change the schedule lives behind one "Adjust plan" button: tell the AI what to change, rebuild the plan, pick today's tasks, or change today's hours (including taking the day off).
- **Today's three bars:** how much study, review and quiz you did today at a glance.
- **Pace suggestion:** if your recent log differs a lot from your set hours, it suggests matching them.
- **Shortage marker:** if there isn't enough time before an exam, the exam rail shows "Nh short" in red next to that subject.
- **Morning briefing, end-of-day card, exam-eve summary:** what to do in the morning, what you did in the evening, and what to look at last the night before an exam.
- **Today's review:** up to 5 questions you got wrong come back each day, spaced out. Get one right three times in a row and it leaves your mistake list.

<p align="center"><img src="docs/screenshots/continue-en.gif" width="880" alt="Continue studying: the last notes open and the timer starts"></p>

### Exam rail
A single vertical line on the right of Today, from today to your last exam. Each exam shows a readiness ring, the D-day and the work left, with the days between exams in between. The nearest exam is highlighted, and ▶ starts timing that subject.

<p align="center"><img src="docs/screenshots/rail-light-en.jpg" width="880" alt="Exam rail"></p>

### Schedule
Tasks are placed within your daily available hours, earliest exam first, so each subject is done by the day before its exam.
- **Calendar, list and timeline** views with a subject filter; the screen turns dark at night.
- **Click a day** to change its hours, or pin, move and add tasks.
- **Drag to move:** drag a block on the calendar to another day. A planned block is pinned there (drop it on a past day to log it as done that day); a block you already studied has its log date changed.
- **Rebuild plan (Adjust plan › Rebuild plan):** write instructions like "Econ on the weekend" and the AI writes the day-by-day plan itself, which the app uses as is. Afterwards it shows the old and new schedule side by side for each day (removed in red, added in green), and you can undo it in one step.
- **View changes:** when checking off or logging changes the schedule, "View changes" in the notice opens the same side-by-side view.

<p align="center"><img src="docs/screenshots/plan-night-en.jpg" width="880" alt="Schedule (night)"></p>
<p align="center"><img src="docs/screenshots/replan-en.gif" width="880" alt="Rebuild plan: write instructions and the schedule changes"></p>

### Subjects
- Edit subjects (name, exam date, color) and tasks (type, estimate, order).
- **Library:** keep lecture files and links, and link the pages each task covers.
- **Complete or delete in place:** click a task's circle to mark it done, or the trash icon to delete it. Your study log stays.
- **Estimate from materials:** the AI reads your materials and estimates each task. It keeps running in the background, and uses your own pace once you have a log.
- **Next exam and past semesters:** after a midterm, "Next exam" sets up the final in the same subject (files and logs stay). Archive finished subjects from the exam retro or the subject screen: they leave Today, the schedule and auto review, and stay browsable by semester under the "Past semesters" tab, where you can still ask questions.

<p align="center"><img src="docs/screenshots/subjects-light-en.jpg" width="880" alt="Subjects"></p>

### Ask about a subject (⌘J)
Stuck while studying? Just ask. **The AI reads the lecture materials you uploaded** and answers in your language and cites the pages it used as `(material p.N)`. Click a citation to open that page.

- **Select to ask:** select text in a note or a PDF and click **Ask ChatGPT/Claude**; the passage is attached to the chat as a quote. Add your own question, or send it as is for a simple explanation. PDFs zoom with ⌘+/⌘− or a pinch.
- **Ask with a picture:** paste (⌘V) or drop a screenshot of a problem.
- **Quiz:** pick a range and 5–20 questions. Turn on "Timed" for a mock exam with mixed difficulty, and see your time and results at the end. Each answer is graded on the spot with an explanation and the source page.
- **Review (retry mistakes, weak spots, one-page summary):** all under one "Review" button in the question window. Redo only what you got wrong, collect concepts you keep missing, or make a printable one-page summary for the night before.
- **Page memos and image pages:** leave a memo on any page, and insert a pasted image into a PDF as a new page after the one you choose.
- Each subject keeps its own conversation, answers are based on the material you are viewing, and the chat window can be dragged and resized.

<p align="center"><img src="docs/screenshots/ask-drag-en.gif" width="880" alt="Select text in notes and ask the AI"></p>
<p align="center"><img src="docs/screenshots/quiz-en.gif" width="880" alt="Quiz: graded with an explanation as you answer"></p>

### Adjust the plan by chatting
Say something like "Did 1 more hour of Ch5, almost done. The exam moved 2 days later" and it proposes changes to progress, estimates, pinned dates, exam dates, subjects, or default study hours. Apply only the ones you pick, and undo if needed.

<p align="center"><img src="docs/screenshots/plan-chat-en.gif" width="880" alt="Adjust the plan by chatting: progress and exam date applied"></p>

### Study notes
Add lecture materials and lecture transcripts (several, each titled by class), write your instructions, and the AI writes study notes in a pen-color style (definitions blue, exam points red, examples green) along with a task list. **Figures, charts and diagrams from the slides are placed where each one is explained.** If you pick your own handwritten notes PDF as the base, **the original pages stay untouched**, and only the new content is inserted between the right pages. Progress shows in the sidebar, and it keeps going if you close the panel.

<p align="center"><img src="docs/screenshots/notes-light-en.jpg" width="880" alt="Study notes"></p>

### Study log
- Actual study time by day and subject, a calendar heatmap and your study streak.
- Edit or delete entries. After an exam, an **exam reflection** compares plan vs. actual and keeps your notes.
- After logging, it offers a **mini quiz** on what you just studied, and checks the real time if a timer ran too long.

<p align="center"><img src="docs/screenshots/records-light-en.jpg" width="880" alt="Study log"></p>

### Also
- **Settings:** language (Korean/English; AI answers follow it), AI account, model and effort, default weekday/weekend hours and per-date exceptions, backup export/import (JSON or zip), theme (auto, light, dark), Quit Iterleaf.
- **AI usage:** your 5-hour and weekly usage shows at the bottom left.
- **Auto-update and desktop app:** new versions apply on their own; launch from the desktop icon.

## Getting started (Mac)

> **Not the hackathon submission.** The commands below install the original Iterleaf app from [t2easure/Iterleaf](https://github.com/t2easure/Iterleaf) (no agent), and the online demo is that original app too. To run the submission, use the quick start at the top of this page or [README.ko.md](README.ko.md).

> Before installing, you can try the screens and scheduling in the [online demo](https://t2easure.github.io/Iterleaf/?lang=en). The demo has no AI features (notes, asking, AI plan changes), and what you enter is saved only in that browser.

1. Open **Terminal** (search "Terminal" in Spotlight, or Applications › Utilities › Terminal).
2. Paste this line and press Enter.

   ```bash
   curl -fsSL https://raw.githubusercontent.com/t2easure/Iterleaf/main/install.sh | bash
   ```

   - It downloads the app to `Iterleaf` in your home folder and installs what it needs (Node.js, and Codex for ChatGPT) inside that folder only. The first install takes 5–10 minutes.
   - When it's done, the app opens in your browser and an **Iterleaf icon appears on your Desktop**. From then on, double-click the icon and it opens in a few seconds.
   - New versions are applied automatically. Your study log and notes are kept.
3. When the app opens, choose your language (English or 한국어; you can change it later in Settings), then follow the steps on the first screen.

   <img src="docs/screenshots/welcome-light-en.jpg" width="720" alt="First screen">

   - **Connect AI:** choose ChatGPT or Claude, click "Connect ChatGPT account" (or Claude) and sign in in the browser window that opens. It stays connected until you disconnect.
   - **Add subjects:** two example subjects are included to show how it works. Edit them, or clear them with "Delete examples and start fresh" and add your own (name, exam date, units to study).
   - **Make notes:** add lecture materials on the subject screen.
4. **The first run right after installing** runs in the Terminal window you installed from. Keep that window open (minimizing is fine); closing it stops the app.
   **When you start it from the Desktop icon later**, a loading screen appears and the app starts in the background, with no Terminal window. To quit, use Settings › Quit Iterleaf.

> If you download the ZIP and double-click `시작하기.command`, macOS may block it as unverified. Use the one-line install above, or click **Done** on the warning, then **Open Anyway** at the bottom of **System Settings › Privacy & Security**.

### AI settings

In Settings, choose the AI (ChatGPT / Claude), the model, and the reasoning effort (separately for notes and for everything else).

<img src="docs/screenshots/settings-light-en.jpg" width="720" alt="AI settings">

### AI usage

- **ChatGPT plan:** runs through OpenAI's official Codex. It counts against your Codex usage, separate from ChatGPT chat.
- **Claude plan:** runs through Anthropic's official Claude Code. It counts against your Claude plan usage.
- Either way, your 5-hour and weekly usage is shown at the bottom left.
- "Estimate from materials" and note making keep running after you close the window, with progress in the sidebar.
- A set of notes usually takes 5–30 minutes.

## Where is my data?

- Subjects, schedule, log and materials are stored **only on your computer**: in browser storage and the app's `data/` folder. Generated notes are in `notes/`.
- The app sends nothing to its own server. Only when you use an AI feature are the selected materials sent to ChatGPT or Claude under your own account.
- The app only opens on your own computer (`127.0.0.1`), so other devices on the same Wi-Fi can't reach it.
- Export and import a JSON or zip backup in Settings.

## Development

```bash
npm install
npm run dev          # http://127.0.0.1:3000
npm test             # scheduling and AI response tests
npm run build:html   # single HTML file without a server (no AI features)
```

- README images: [scripts/readme/](scripts/readme/) (captured with fictional sample data; animations are `clips.mjs`)

- Scheduling: [lib/scheduler.ts](lib/scheduler.ts)
- AI runner (shared by Claude Code / Codex): [lib/server/ai.ts](lib/server/ai.ts)
- Note template: [lib/noteTemplate.ts](lib/noteTemplate.ts)

Built with Next.js 16, React 19, TypeScript, Tailwind CSS 4 and zustand.
