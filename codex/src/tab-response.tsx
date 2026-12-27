import { RESPONSE_ARROW, RESPONSE_ARROW_D, RESPONSE_NAME, responseWords } from '../../core/view/response'

/** The arrow before what the person sent, in the color of its line. */
export const ResponseArrow = () => (
  <svg class="response-arrow" viewBox="0 0 12 12" role="img" aria-label={RESPONSE_NAME}>
    <path d={RESPONSE_ARROW_D} stroke-width={RESPONSE_ARROW.stroke} />
  </svg>
)

/** A press's result. The words of what the person sent wrap after its arrow. */
export function ResultText({ text }: { text: string }) {
  const words = responseWords(text)
  if (words === null) return <>{text}</>

  return (
    <span class="response">
      <ResponseArrow />
      <span>{words}</span>
    </span>
  )
}
