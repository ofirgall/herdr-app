## Purpose

Terminal panes in herdr-app forward mouse back/forward buttons to mouse-reporting programs and focus the pane on a middle-click press (fork commits #10, #13).

## ADDED Requirements

### Requirement: Back and forward buttons are forwarded
When the terminal program has enabled mouse reporting, mouse back and forward button presses and releases SHALL be encoded as buttons 8 and 9 and sent to the program in its mouse encoding.

#### Scenario: SGR mouse mode
- **WHEN** a program enables SGR mouse reporting and the user presses back
- **THEN** the program receives `CSI < 128 ; x ; y M` and on release `CSI < 128 ; x ; y m`

#### Scenario: No mouse reporting
- **WHEN** the program has not enabled mouse reporting
- **THEN** back and forward are not sent to the program

### Requirement: Middle-click focuses the pane
A middle-button press in an unfocused terminal pane SHALL focus that pane and still be forwarded to the program as today.

#### Scenario: Middle-click other pane
- **WHEN** pane A is focused and the user middle-clicks pane B
- **THEN** pane B becomes focused and its program receives the middle press
