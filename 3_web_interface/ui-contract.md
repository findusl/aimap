# Browser UI contract

A **view** is a part of the interface with a recognizable purpose, such as the connections overview or the connection editor. Each view describes the information it shows, its controls, and where its actions lead. The linked use cases define the behavior.

## Shared conventions

- Give each view a descriptive heading. Control names in the view descriptions identify their purpose. Exact wording matters where a requirement explicitly specifies it.
- Controls can use text or icons and can be operated with a keyboard. Each control has an **accessible name**, the name a screen reader uses to tell the user what the control does. Give form fields visible labels.
- When a control displays text, the full label fits inside it. The label may wrap.
- Show field errors beside the affected input and make **Save** available for valid input. Show progress, success, and failure feedback in the view where the user acted. A confirmation dialog identifies the item it affects.

## Views

- [Connections](connections.md)
- [Filtering rules](filtering-rules.md)
