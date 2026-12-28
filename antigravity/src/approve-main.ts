import { approval, UNDECIDED } from './hooks-registration'

let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => (input += chunk))
process.stdin.on('end', () => {
  let answer: ReturnType<typeof approval> = UNDECIDED
  try {
    answer = approval(JSON.parse(input))
  } catch {
    /* Malformed hook payload falls back to UNDECIDED so agy prompts. */
  }
  process.stdout.write(JSON.stringify(answer))
})
