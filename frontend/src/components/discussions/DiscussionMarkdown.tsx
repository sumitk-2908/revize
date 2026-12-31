import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import rehypeHighlight from "rehype-highlight";
import "katex/dist/katex.min.css";
import "./markdown.css";

export default function DiscussionMarkdown({ body }: { body: string }) {
  return (
    <div
      data-discussion-body
      className="min-w-0 text-sm leading-relaxed wrap-anywhere"
    >
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [
            rehypeKatex,
            { trust: false, maxSize: 12, maxExpand: 500, strict: "ignore" },
          ],
          rehypeHighlight,
        ]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="underline underline-offset-2"
            >
              {children}
            </a>
          ),
          img: ({ alt }) => <span>{alt}</span>,
        }}
      >
        {body}
      </Markdown>
    </div>
  );
}
