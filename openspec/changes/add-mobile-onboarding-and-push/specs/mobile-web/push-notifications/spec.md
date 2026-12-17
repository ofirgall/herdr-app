# Spec Delta

## Purpose

Tells the person on their phone when an agent needs them, or has finished if they asked for that, even while the app is closed. It never repeats what they have already seen.

## ADDED Requirements

### Requirement: Push keys are made once and kept
On first start, the host service SHALL generate a VAPID key pair and store it in its state folder. It SHALL never replace the pair unless the person asks with `herdr-mobile push-keys --force`, which also drops every subscription.

#### Scenario: Restart keeps subscriptions
- **WHEN** the host service restarts
- **THEN** it uses the same VAPID keys and existing subscriptions keep working

### Requirement: A paired device turns notifications on from the app
In Settings, a paired device SHALL offer Notifications. Turning it on asks the browser's permission from that tap, subscribes with the host's public VAPID key, and registers the subscription with the device token. Turning it off SHALL unsubscribe and delete the subscription on the host.

#### Scenario: Turn on in the installed iPhone app
- **WHEN** a person taps Notifications on in the home-screen app and allows the permission prompt
- **THEN** the host stores the subscription for that device and the app shows notifications as on

#### Scenario: In a Safari tab
- **WHEN** the app runs in a Safari tab on iOS
- **THEN** the switch is disabled with "Add to Home Screen to get notifications"

### Requirement: Needs-you pushes after a grace period
The notifier SHALL watch the local core's events, including forwarded remote ones. When an agent's status becomes `blocked` or `error` and stays so for a grace period (default 10 s), it SHALL push to every subscribed device with Needs you on. Needs you is on by default.

#### Scenario: Agent asks a question
- **WHEN** an agent becomes blocked and stays blocked for 10 seconds
- **THEN** each subscribed device gets one notification naming the agent and where it runs

#### Scenario: Answered within the grace period
- **WHEN** an agent becomes blocked and someone answers it within 10 seconds
- **THEN** no push is sent

### Requirement: Finished pushes only when chosen
When an agent's turn ends (a `turn` event while not blocked), the notifier SHALL push to devices that have Finished on, after the same grace period. Finished is off by default.

#### Scenario: Default off
- **WHEN** a turn ends and the device never turned Finished on
- **THEN** that device gets no push for it

### Requirement: Pushes wait while someone uses the computer
When a push is due and this computer had keyboard or mouse input within `awayMs` (default 60 s, `settings.json`; 0 turns it off), the notifier SHALL hold it and look again when that time would have passed. It SHALL send once the computer has been idle that long, only if the agent still needs the person (or the turn is still unseen). When the idle time can't be read, it SHALL send as usual.

#### Scenario: Answered at the desk
- **WHEN** an agent becomes blocked while the person is typing at the computer, and they answer it there two minutes later
- **THEN** no push is sent

#### Scenario: Walks away
- **WHEN** an agent is blocked while the person is typing, and they then leave the computer
- **THEN** the push goes out one minute after their last input

### Requirement: Seen agents are not pushed
Before sending, the notifier SHALL skip an agent whose `herdr.seen` label is already at or above its current turn. It SHALL skip a needs-you push if the agent was already answered.

#### Scenario: Seen on the desktop
- **WHEN** an agent finishes and the person looks at it on the desktop within the grace period
- **THEN** no Finished push is sent

### Requirement: One push per agent per event
The notifier SHALL send at most one push per agent per needs-you episode, and per finished turn. It SHALL tag notifications by machine and terminal address, so a newer one replaces an older one for the same agent instead of stacking.

#### Scenario: Flapping status
- **WHEN** an agent goes blocked, working, then blocked again within the same turn
- **THEN** the later push replaces the earlier notification instead of adding a second one

### Requirement: Notification content and privacy
A push SHALL carry a title (`<program> · <space or folder> needs you` or `… finished`), a body with the agent's last line or terminal title (at most 120 characters), the URL of the agent's terminal screen, and the tag. With "Hide agent text" on for a device, its pushes SHALL carry only "An agent needs you" or "An agent finished" and the URL.

#### Scenario: Hide agent text
- **WHEN** a device has Hide agent text on and an agent needs you
- **THEN** that device's push payload contains no agent output, program name or folder

### Requirement: Tapping a notification opens the agent
Tapping a notification SHALL open the installed app, or focus it if it is already open, on that agent's Terminal screen.

#### Scenario: Tap from the lock screen
- **WHEN** a person taps a needs-you notification for vps/t7
- **THEN** the app opens on the Terminal screen of vps/t7

### Requirement: The app icon shows what is waiting
Each push SHALL carry the device's current count of waiting agents (needs you, plus finished-and-unseen if Finished is on), and the app SHALL set the app badge to it where the browser supports badges. Opening the app SHALL reset the badge from current state and close notifications for agents that are no longer waiting.

#### Scenario: Answered elsewhere
- **WHEN** two agents need you, the person answers one on the desktop, and then opens the app
- **THEN** the badge shows 1 and only the remaining agent's notification stays

### Requirement: Test push and dead subscriptions
`herdr-mobile push-test` SHALL send a test notification to every subscription and report each result. A subscription that the push service answers with 404 or 410 SHALL be deleted.

#### Scenario: Reinstalled app
- **WHEN** a push to an old subscription returns 410
- **THEN** the host deletes that subscription and keeps the device's other subscriptions

### Requirement: The notifier stays connected
The notifier SHALL reconnect to the local core with backoff when the connection drops. After it reconnects, it SHALL NOT push for states that were already pushed before the drop.

#### Scenario: Core restart
- **WHEN** herdr-core restarts while an agent stays blocked
- **THEN** the notifier reconnects and sends no second push for that agent
