import { parseYaml } from '../../e2e/yaml'
export { fromSteps, appendYamlStep } from '../../e2e/yaml'
// Store only a small number of successful parses. The editor, target URL and
// run preview share the same immutable plan without retaining every keystroke.
const plans = new Map<string, ReturnType<typeof parseYaml>>()
export function parse(source: string) {
  const current = plans.get(source)
  if (current) return current
  const plan = parseYaml(source)
  if (plans.size >= 16) plans.delete(plans.keys().next().value!)
  plans.set(source, plan)
  return plan
}
