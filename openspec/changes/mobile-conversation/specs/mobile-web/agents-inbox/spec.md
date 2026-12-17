# Spec Delta

## MODIFIED Requirements

### Requirement: Quick replies from the row
A needs-you row SHALL offer quick replies that send without leaving the Inbox, and SHALL disable them while the machine is not connected:
- **an open ask with a single question and its own choices, or a permission ask:** its choices, answered through the host as an ask answer;
- **any other open ask:** an Answer button that opens the conversation with the ask's form;
- **no open ask:** y, n and continue, which send their text and Return to that terminal.

#### Scenario: Reply y
- **WHEN** the person taps y on the row of a blocked agent with no open ask
- **THEN** the terminal receives "y\r" and the Inbox stays open

#### Scenario: Pick a question's option
- **WHEN** a Claude agent asks "Which auth method?" with the options OAuth and API key, and the person taps API key on its row
- **THEN** Claude receives "API key" as the answer, the terminal's dialog closes, and the row leaves Needs you

#### Scenario: Multi-select question
- **WHEN** the open ask is a multi-select question
- **THEN** the row shows Answer, which opens the conversation with the question's form

#### Scenario: Answered elsewhere first
- **WHEN** the person taps a choice after the same ask was answered on the computer
- **THEN** a toast says "Already answered on the computer", and nothing is sent
