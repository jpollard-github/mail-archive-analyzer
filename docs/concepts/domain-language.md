# Mailbox-analysis domain language

- **Mailbox entity:** one exact normalized address plus source-scoped observations. It is not proof of a natural person, household, organization, or relationship.
- **Exact mailbox:** the equality key for one normalized address. Equality may align sources; it does not merge different addresses.
- **Authoritative self identity:** an address explicitly listed in private configuration as belonging to the archive owner. Frequency never establishes ownership.
- **Explicit person mapping:** a private, human-authored mapping of multiple mailboxes to one person. Candidates and name similarity do not create one.
- **Candidate-forming evidence:** evidence allowed to place a cross-address pair in a human decision queue. It proposes review; it does not accept a merge.
- **Corroborating evidence:** evidence that can qualify or caution an independently formed candidate. It cannot form a candidate by itself.
- **Alias signal:** a bounded observation of possible display-name fragmentation. It is not a merge request or person identity.
- **Unresolved fragmentation:** evidence that one person may remain represented by multiple mailbox rows. It adds a limitation, never a silent merge.
- **Source alignment:** matching observations across sources by an allowed identity method. The default method is exact-mailbox equality; an existing explicit person map may add a separate mapped view.
- **Source aggregation:** whether source observations are combined. Gmail and Outlook remain separate unless a metric explicitly defines a permitted aligned view.
- **Question readiness:** whether required inputs and safeguards support a future calculation. It is not a result and does not imply that analysis ran.
- **Evidence card:** a future bounded, rendered evidence unit. No evidence cards exist in the contract-only pass.
- **Artifact binding:** a recorded size or digest that proves a stage used a specific artifact version. It does not validate the artifact’s interpretation by itself.
- **Run state:** private execution metadata for fingerprints, relative output paths, status, counts, sizes, and hashes. It is not an analysis result.
- **Completion gate:** a fail-closed artifact recording that stated prerequisites passed. It grants only the capability named by that gate.
