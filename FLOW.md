# Screen composition and pre-build check

Written after DESIGN.md and before UI implementation.

| Stage | What is shown | Press order | Result of pressing | Payment / transmission |
| --- | --- | --- | --- | --- |
| Entry, own code | Title, “5 questions. 4 choices each.”, labeled editor, sample source, empty replay explanation | Paste executable Python including a call → Quiz me | Local Python runs; first of the available questions opens | Directly below primary button: “Free to use. No sign-up. Code and answers stay on this device.” |
| Entry, sample | Exact running_total source, outline Try the sample button, “Loads the code and starts your quiz.” | Try the sample | Fills editor, runs it, opens question 1 in one action | Same privacy line remains next to main actions; no payment or registration anywhere |
| Running | Loading status, Stop running button | Wait or Stop running | Quiz opens, or worker stops and editor is restored | Local execution only; status says running on this device |
| Question | Current number, one prompt, four native radios, source, Check answer | Choose with arrow keys → Check answer | Commits one choice, shows correct/incorrect text | No request for an answer; score stays in page memory |
| Correct | Result notice and chosen answer | Next question | Opens next unanswered question | No submission to a server |
| Incorrect | Chosen/correct values, highlighted code, recorded variables, value trail | Previous step / Next step → Next question | Replays saved moments without executing code again; then next question | No network or payment; replay is local |
| Fifth answer | Feedback plus See results | See results | Actual score and five answer marks | No network or payment |
| Results | Score, answer review, Try again and Use different code | Try again, or Use different code | Resets same recorded quiz, or opens editor with previous source | No account, transmission, or storage service |
| Empty input | Specific error, focused editor | Paste code, or Try the sample | New run can start | No run or request on empty input |
| No questions | Why there is no usable quiz; add a call/loop or try sample | Edit → Quiz me, or Try the sample | Attempts a useful executable input | No invented questions |
| Python error / limit | Specific execution issue and next action; editor retained | Fix code → Quiz me | Executes corrected source | No remote execution |

## Coverage before building

| Requirement / observed confusion | Planned resolution | Status |
| --- | --- | --- |
| First action is obvious | One filled Quiz me action; sample is secondary | Covered |
| Sample inserts or runs? | Try the sample + explicit explanation; one press starts question 1 | Covered |
| Choice vs typing? | “5 questions. 4 choices each.” on entry | Covered |
| Privacy too far away | Free/no sign-up/no transmission line immediately below primary | Covered |
| Duplicate answers in five questions | Exact answer-text uniqueness in selection; regression counters | Covered |
| Reference C hierarchy | Question/editor left, code/replay right, stacked on mobile | Covered |
| Keyboard and focus | Native radios, buttons, labels; focus heading on stage change | Covered |
| Announcements and non-color cues | aria-live status/error; ✓ / × and words | Covered |
| Reduced motion | No automatic playback; reduced-motion CSS | Covered |
| 1440 and 390 widths | Responsive grid; code scrolls within its pane | Covered |
| Honest trace and count | Values, question count, score, and trail derive from actual result | Covered |
| Short English error and empty states | State the issue and a concrete next action | Covered |
| Local fonts and runtime | Bundle licensed local fonts; serve existing pinned runtime locally | Covered |

Implementation gate: all requirements mapped above. Proceed to build.

## Post-build verification

All mapped requirements above are implemented. `npm run test:ui` passes 14/14
scenarios with 167 assertions. Keyboard-only sample flows pass at 1440×900 and
390×844. All 60 observed product requests are local asset GETs, with no bodies;
answer/replay navigation adds zero requests. `npm test` checks zero repeated
answers in 160 quizzes. See [files/REPORT_POLISH.md](files/REPORT_POLISH.md) for recorded test results and [files/screens](files/screens) for screenshots.
