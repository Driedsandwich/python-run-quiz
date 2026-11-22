# Trace Quiz — design before implementation

## 1. Structure and intent

Reference C is the layout contract: one large working surface, a dominant
question/editor on the left, and a narrower code/replay column on the right.
The header carries the name, not the privacy promise. The primary action and
its privacy promise stay together. Replay navigation belongs inside replay;
quiz progression belongs under the answer. On phones the reading order is
question → choices → feedback → code/replay → continue.

The entry screen says “5 questions. 4 choices each.” The sample button says
“Try the sample” and explicitly loads, runs, and opens the first question.
Pasted code uses “Quiz me”. It is the only filled action on the entry screen.
Results show the actual score, five answer marks, and retry/edit actions.

## 2. Color: six named colors

| Name | Hex | Role and reason |
| --- | --- | --- |
| Paper | #FFFFFF | Main workspace; keeps code and questions crisp. |
| Mist | #F2F5F7 | Page and secondary surfaces; cool rather than cream. |
| Ink | #182D3B | Text and dividers; softer than absolute black. |
| Tide | #006B68 | Main action and correct answers; suggests careful inspection. |
| Replay blue | #3559CA | Current line, keyboard focus, and trace position. |
| Error red | #AA3545 | Wrong answers; always paired with a mark and words. |

Light tints use these colors mixed with Paper. No decorative gradients.
The code pane has rules and a line gutter, the replay has a blue edge, and
the main surface has a quiet border: they do not form a wall of identical,
rounded, shadowed cards. No fluorescent-on-black theme, uppercase captions,
or tiny messages separated by middle dots.

## 3. Type

Self-host unmodified DejaVu Sans regular/bold and DejaVu Sans Mono regular.
The local font distribution includes a redistribution license; include that
license beside the font files. No remote font stylesheet or font request.
Sans gives questions clear, open shapes; Mono aligns executable code and
recorded values. These are available local assets, not guessed font licenses.

Desktop scale: brand 26px; entry/result title 44–48px; question 30px;
section title 18px; body 16px; auxiliary labels 13–14px; code 14px.
Mobile: title 32px; question 24px; body 15px; code 12px.
Prose is limited to 64ch (always below 80 characters per line).
Code can scroll horizontally without making the page wider.

## 4. Spacing and layout

Use a 4px base, with 8/12/16/24/32/48/64px spacing. Desktop max width
1328px, page padding 48px, main surface padding 32px. Two columns use
approximately 58:42 with a 32px gap. At 900px switch to one column.
At 390px use 16px page padding and 20px workspace padding. Controls have
at least 44px touch height. Answer rows are full-width labels.
Corners: main surface 16px; code 6px; controls 8px; progress badge pill.
No shadows are needed to establish the reading order.

## 5. Components

| Component | Behavior |
| --- | --- |
| Brand / small trace symbol | Quiet header, with local execution label. |
| Source field | Visible label, editable monospaced text, tab keeps navigation. |
| Filled / outline / text buttons | Primary / secondary / return actions. |
| Progress strip | Actual current question and completed answer marks. |
| Choice rows | Native radios, four labels, check button before commitment. |
| Result notice | Icon + words + chosen/correct values; aria-live announcement. |
| Code pane | Actual source lines; recorded current line highlighted. |
| Replay pane | Recorded locals, current moment, previous/next controls. |
| Empty / error bands | Explain what happened and the next useful action. |
| Score display | Actual numerator, denominator, and each answer outcome. |

## 6. One distinctive moment: the value trail

On a missed loop question, a compact “total after each iteration” trail
shows the actual sequence from the recorded execution. Its selected value
is visually tied to the current code line and variable snapshot. Moving
back/forward changes the line and snapshot; the matching completed-pass
value is marked only when that exact moment is selected. The sample's
-1 → 3 → 2 → 12 is computed from the record, never hard-coded.
A line snapshot is BEFORE the highlighted line executes. State this in
plain English so the UI never labels a pre-line value as a post-line value.

## 7. Interaction quality

All actions use native controls. Focus is a visible 3px Replay-blue outline
with an offset. Navigation focuses the new question/result heading. Feedback
and errors use persistent aria-live regions; wrong/correct states have words
and symbols, not color alone. Replay is manual; respect reduced motion.
Do not send code, answers, or telemetry. Load runtime, styles, and fonts only
from this folder. The local server serves static files; no account or payment.

## 8. Question selection

Keep the recorder, worker, grading, trace schema, and existing exclusions.
Reject a candidate when its exact answer text already appears in the quiz,
even across question types. Keep at most two questions per type. Add recorded
loop-entry accumulator values as lower-priority candidates, so the pictured
sample can still have five distinct answers. If five honest questions cannot
be made, tell the learner the actual count; never pad or invent a value.
Count duplicate answers in regression tests across the existing samples and
seeds. Preserve every existing test case and the legacy smoke page.
