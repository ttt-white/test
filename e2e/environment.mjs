import { readFileSync, existsSync } from 'node:fs'
import { parse } from 'dotenv'
import rules from './families.json' with {type:'json'}

// Only the backend reads this pipe. Never print credentials when invoked in a terminal.
if (process.env.WB_PRIVATE_CONFIG !== '1' || process.stdout.isTTY) process.exit(1)
const read = (file) => existsSync(file) ? parse(readFileSync(file)) : {}
const config = { ...read('.env'), ...read('.env.local'), ...process.env }
const value = (key, fallback = '') => config[`MIDSCENE_MODEL_${key}`]?.trim() || fallback
const name = value('NAME','deepseek-flash')
const family = rules.find(rule=>new RegExp(rule.pattern,'i').test(name))?.family
process.stdout.write(JSON.stringify({
  BaseURL: value('BASE_URL','https://api.deepseek.com'),
  Name: name, Family: value('FAMILY',family),
  Protocol: value('PROTOCOL','openai-chat'), Key: value('API_KEY')
}))
