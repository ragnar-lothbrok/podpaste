/** Two namespaces can hold pods with the same name, so both have to match. */
export const isAbout = (f: { pod?: string; namespace?: string }, p: { name?: string; namespace?: string }) =>
  f.pod !== undefined && f.pod === p.name && f.namespace === p.namespace;
