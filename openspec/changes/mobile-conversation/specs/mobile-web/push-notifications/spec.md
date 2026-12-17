# Spec Delta

## MODIFIED Requirements

### Requirement: Notification content and privacy
A push SHALL carry:
- a title (`<program> · <space or folder> needs you` or `… finished`);
- a body (at most 120 characters): the agent's last line or terminal title, or for an agent with an open ask, its summary (the first question, the tool asked about, or "Plan ready for review");
- the URL of the agent's screen;
- the tag.

With "Hide agent text" on for a device, its pushes SHALL carry only "An agent needs you" or "An agent finished" and the URL.

#### Scenario: Hide agent text
- **WHEN** a device has Hide agent text on and an agent needs you
- **THEN** that device's push payload contains no agent output, question, program name or folder

#### Scenario: Agent asks a question
- **WHEN** a Claude agent stays blocked on the question "Which auth method?"
- **THEN** the needs-you push's body is "Which auth method?"

### Requirement: Tapping a notification opens the agent
Tapping a notification SHALL open the installed app, or focus it if it is already open. A Claude agent whose conversation is available SHALL open on its conversation screen, with the open ask's form on top for a needs-you push about an ask. Any other agent SHALL open on its Terminal screen.

#### Scenario: Tap from the lock screen
- **WHEN** a person taps a needs-you notification for vps/t7, a shell agent without a conversation
- **THEN** the app opens on the Terminal screen of vps/t7

#### Scenario: Tap a question push
- **WHEN** a person taps the needs-you push for mac/t3, whose Claude agent asks a question
- **THEN** the app opens on mac/t3's conversation with the question's form open
