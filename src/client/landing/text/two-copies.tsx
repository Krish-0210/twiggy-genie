import { Fragment, type ReactNode } from "react";
import { toLines } from "./lines";

type Props = { text: string; children: (word: string) => ReactNode };

// A text in two copies. Screen readers get the whole text, which is not seen. The eyes get the words,
// one by one, so each can move. Between the words stand normal spaces, so the lines break as always.
export function TwoCopies({ text, children, ...attributes }: Props & { [data: `data-${string}`]: boolean }) {
  return (
    <>
      <span className="visually-hidden">{text}</span>
      <span aria-hidden="true" {...attributes}>
        {toLines(text).map((words, line) => (
          <Fragment key={line}>
            {line > 0 && <br />}
            {words.map((word, index) => (
              <Fragment key={index}>
                {index > 0 && " "}
                {children(word)}
              </Fragment>
            ))}
          </Fragment>
        ))}
      </span>
    </>
  );
}
