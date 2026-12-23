# Cyber Compliance

Cyber Compliance is a design-stage evidence matrix for electrical automation assets. It screens each asset against NERC CIP-002, CIP-005, CIP-007 and IEC 62443-3-3 SR 1, SR 3, and SR 5. It does not certify compliance or determine legal applicability.

Use **Add from project** to create candidate records from equipment, panels, and relay/RTU-like one-line components. Complete the asset class, criticality, electronic security zone, firmware version, protocol inventory, remote-access controls, password policy, patch status, and applicability evidence. Run the assessment to identify missing evidence, save the project-backed result, export the matrix to CSV, or include the **Cyber Compliance Evidence Matrix** in a report package.

For remote assets, a pass requires an approved path, MFA, logging, password-policy evidence, and a current patch status. Formal CIP and IEC 62443 assessments need owner-approved boundaries, evidence, and a qualified compliance review.

## Using the page

- **Add from project** brings in the devices of the Equipment List and the Panel Schedule, and the relays, switches, breakers and meters of the One-Line. It only adds what is new. Rows you filled in stay as they are, and you can take the new rows out again.
- A row needs an ID. Without one it is marked, not checked and not kept.
- Criticality is low, medium, high or BES cyber asset. Another word from an older list stays in the row and counts as medium. The row says so.
- After a run the answer comes first, then a table with one row for each device and one column for each group of rules. The list below names every entry, with what is missing at the top.
