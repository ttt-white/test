import { parseYaml } from '../../e2e/yaml'
export { fromSteps, appendYamlStep } from '../../e2e/yaml'
// Store only a small number of parses. The editor, target URL and
// run preview share the same immutable plan without retaining every keystroke.
const plans = new Map<string, ReturnType<typeof parseYaml> | Error>()
export function parse(source: string) {
  const current = plans.get(source)
  if (current instanceof Error) throw current
  if (current) return current
  if (plans.size >= 16) plans.delete(plans.keys().next().value!)
  // While editing, an incomplete document is common. Reuse its error for
  // the other consumers instead of re-parsing it in each panel.
  try {
    const plan = parseYaml(source)
    plans.set(source, plan)
    return plan
  } catch (error) {
    if (error instanceof Error) plans.set(source, error)
    throw error
  }
}
