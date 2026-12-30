import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
// Лёгкий Prism: только языки, которые реально встречаются в ответах/коде.
// Полный `react-syntax-highlighter` тянул все языки (~мегабайты) в главный чанк.
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import { oneLight, vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import cpp from 'react-syntax-highlighter/dist/esm/languages/prism/cpp';
import csharp from 'react-syntax-highlighter/dist/esm/languages/prism/csharp';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import java from 'react-syntax-highlighter/dist/esm/languages/prism/java';
import rust from 'react-syntax-highlighter/dist/esm/languages/prism/rust';
import go from 'react-syntax-highlighter/dist/esm/languages/prism/go';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';
import { copyTextToClipboard } from '../lib/clipboard';

const HL: any = SyntaxHighlighter as any;
HL.registerLanguage('cpp', cpp);
HL.registerLanguage('c++', cpp);
HL.registerLanguage('csharp', csharp);
HL.registerLanguage('cs', csharp);
HL.registerLanguage('python', python);
HL.registerLanguage('py', python);
HL.registerLanguage('javascript', javascript);
HL.registerLanguage('js', javascript);
HL.registerLanguage('typescript', typescript);
HL.registerLanguage('ts', typescript);
HL.registerLanguage('bash', bash);
HL.registerLanguage('sh', bash);
HL.registerLanguage('json', json);
HL.registerLanguage('yaml', yaml);
HL.registerLanguage('yml', yaml);
HL.registerLanguage('markup', markup);
HL.registerLanguage('html', markup);
HL.registerLanguage('xml', markup);
HL.registerLanguage('css', css);
HL.registerLanguage('java', java);
HL.registerLanguage('rust', rust);
HL.registerLanguage('go', go);
HL.registerLanguage('markdown', markdown);
HL.registerLanguage('md', markdown);

export function CodeBlock(props: { children?: React.ReactNode; className?: string; light?: boolean; language?: string; noCopy?: boolean }) {
  const [copied, setCopied] = useState(false);
  const code = String(props.children ?? '').replace(/\n$/, '');
  const match = /language-([\w+-]+)/.exec(props.className || '');
  const lang = props.language || match?.[1] || '';
  const inline = !lang && !code.includes('\n');
  if (inline) return <code className={props.className}>{props.children}</code>;
  return (
    <div className="code-block-wrap">
      {!props.noCopy && (
      <button
        className="copy-btn"
        title="Скопировать код"
        onClick={async () => {
          const ok = await copyTextToClipboard(code);
          if (ok) {
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }
        }}
      >
        {copied ? <><Check size={12} style={{ verticalAlign: -2, marginRight: 4 }} />Скопировано</> : <><Copy size={12} style={{ verticalAlign: -2, marginRight: 4 }} />Копировать</>}
      </button>
      )}
      <HL style={(props.light ? oneLight : vscDarkPlus) as any} language={lang || 'text'} PreTag="div">
        {code}
      </HL>
    </div>
  );
}

export default function Markdown({ text, light }: { text: string; light?: boolean }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        code(props: any) {
          return <CodeBlock className={props.className} light={light}>{props.children}</CodeBlock>;
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}
