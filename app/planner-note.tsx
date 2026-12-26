import Markdown, { type Components } from "react-markdown";

const components: Components = {
  h1: "h2",
  h2: "h2",
  h3: "h2",
  h4: "h3",
  h5: "h4",
  h6: "h5",
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
};

export default function PlannerNote({ markdown }: { markdown: string }) {
  return <article className="note-markdown">
    <Markdown components={components} skipHtml>{markdown}</Markdown>
  </article>;
}
