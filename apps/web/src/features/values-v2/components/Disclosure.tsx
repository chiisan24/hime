import { ChevronDown } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";

type DisclosureProps = Readonly<{
  /** 閉じているときも見える見出し（何が入っているかが分かる短い言葉） */
  summary: string;
  children: ReactNode;
  /**
   * box   : 枠で囲む（結果画面の「詳しい分析」など、まとまった内容を畳む）
   * plain : 枠なし。カードの中の補足を畳む（見出しだけが小さく出る）
   */
  variant?: "box" | "plain";
  className?: string;
}> &
  Omit<HTMLAttributes<HTMLDetailsElement>, "children" | "className">;

/**
 * 折りたたみ。標準の details と summary を使うので、Enter・Space で開閉でき、読み上げにも開閉の状態が伝わる。
 * 初期状態は閉じる（open を渡さない）。閉じている間の内容も画面の外へ消えるだけで、文書には残る。
 */
export function Disclosure({ summary, children, variant = "box", className = "", ...rest }: DisclosureProps) {
  const isBox = variant === "box";
  return (
    <details
      className={`group ${isBox ? "rounded-[var(--radius-btn)] border border-line bg-white" : ""} ${className}`}
      {...rest}
    >
      <summary
        className={`flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-bold text-primary-dark marker:content-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden ${
          isBox ? "justify-between rounded-[var(--radius-btn)] px-4 py-2" : "w-fit rounded-md py-1"
        }`}
      >
        <span>{summary}</span>
        <ChevronDown
          aria-hidden="true"
          className="size-4 shrink-0 transition-transform group-open:rotate-180"
        />
      </summary>
      <div
        className={`text-sm leading-6 text-ink ${isBox ? "border-t border-line px-4 py-4" : "pt-1 pb-2"}`}
      >
        {children}
      </div>
    </details>
  );
}
