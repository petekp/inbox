## Your answer

Write one line for each check in `<checks>` that passes, and one line for each wrong place when a check fails. Write the evidence before the verdict:

```text
<check id> | <evidence> | pass
<check id> | "<the page's words>" <the fact they break> | fail
<check id> | missing "<words from the facts>" <where the page should have them> | fail
```

- Give every check in `<checks>` a verdict, in the order `<checks>` gives. A check that passes has one line and no other.
- When a check fails in several places, write a line for each. Name every wrong place.
- For a fail, start with the wrong words, copied exactly from `<page>`, in double quotes. Include the row's name, so the line says which row is wrong. Then give the fact they break, in the facts' words.
- When the page is wrong because it leaves something out, start with `missing`, then the words in `<facts>` that name what it leaves out, copied exactly, in double quotes.
- For a pass, give the fact the pass rests on, in a few words. Name at least one row or piece it is about, as the page or the facts name it, also when the check is about the whole page.
- Code refuses a verdict with no evidence, a pass whose evidence names nothing on the page or in the facts, and a fail whose quoted words are not on the page or in the facts. It also refuses a line about a check that is not in this form.
- Keep each verdict on one line. Write nothing else.

For example:

```text
head | Focus now is adding two-factor sign-in, which the head names | pass
each-once | SMS codes, Recovery codes and 3.0 release have one row each | pass
marks | "● 3.0 release" while the facts say 3.0 release: delivered | fail
marks | missing "Authenticator setup" which is not started yet and has no row and no fold | fail
```
