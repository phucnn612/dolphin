/**
 * Dolphin – MathText Component
 * Renders mixed text containing LaTeX ($...$ and $$...$$) and [IMG: …] tokens with KaTeX.
 *
 * KaTeX renders synchronously, so there is no global re-typeset pass: each snippet is
 * converted once and memoised (the per-second exam timer no longer re-processes math).
 *
 * Usage:
 *   <MathText text="Tính $x^2 + y^2$ và $$\int_0^1 f(x) dx$$" />
 */

import 'katex/dist/katex.min.css'; // loaded with the first math on screen, not on the landing page
import 'katex/contrib/mhchem';
import katex from 'katex';
import ExamImage from './ExamImage';
import { Component, memo, useMemo, useState } from 'react';
import { normalizeUnicodeToLatex, normalizeWordMangledMath, tokenizeMath } from '../math/mathUtils';

// Rendered KaTeX HTML by formula, shared by every MathText: a question re-mounted on the next
// page (or in review) reuses its markup instead of laying out the formula again. Bounded.
const htmlCache = new Map();
const CACHE_LIMIT = 2000;
const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function renderMath(math, displayMode) {
  const key = (displayMode ? 'B' : 'I') + math;
  let html = htmlCache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(math, { displayMode, throwOnError: false });
    } catch (error) {
      // Same contract as react-katex: parse/type errors show their message, anything else
      // reaches MathErrorBoundary.
      if (!(error instanceof katex.ParseError || error instanceof TypeError)) throw error;
      html = escapeHtml(String(error.message));
    }
    if (htmlCache.size >= CACHE_LIMIT) htmlCache.delete(htmlCache.keys().next().value);
    htmlCache.set(key, html);
  }
  return html;
}

function KatexMath({ math, block }) {
  const html = renderMath(math, block);
  return block
    ? <div data-testid="react-katex" dangerouslySetInnerHTML={{ __html: html }} />
    : <span data-testid="react-katex" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** A picture in a question: a moderate size, and as wide as the paper after a click. In an answer the click picks the answer. */
function Picture({ src }) {
  const [large, setLarge] = useState(false);
  const [figure, setFigure] = useState(false);
  return <ExamImage src={src} alt="Hình minh họa trong đề" loading="lazy" decoding="async" className="exam-picture" data-large={large || undefined} data-figure={figure || undefined}
    onLoad={e => setFigure(e.currentTarget.naturalWidth > 240 || e.currentTarget.naturalHeight > 120)}
    onClick={e => { if (!e.target.closest('.cursor-pointer, button, label, a')) setLarge(!large); }} />;
}

function MathText({ text, className = '' }) {
  const tokens = useMemo(() => {
    if (!text) return null;
    // 1. Clean up Word mangled math, 2. Unicode symbols → LaTeX, 3. tokenize
    return tokenizeMath(normalizeUnicodeToLatex(normalizeWordMangledMath(text)));
  }, [text]);

  if (!text) return null;

  // No math / image tokens → plain text (fast path). Normalised text, not the raw input:
  // normalisation can also remove math (a saved $\sqrt{4}$ that is really sqrt(4) in code).
  if (!tokens.some((t) => t.type !== 'text')) {
    return <span className={className}>{tokens.map((t) => t.content).join('')}</span>;
  }

  return (
    <span className={`math-text ${className}`}>
      {tokens.map((token, i) => {
        if (token.type === 'text') return <span key={i}>{token.content}</span>;
        if (token.type === 'block') {
          return (
            <span key={i} className="block my-2">
              <MathErrorBoundary fallback={token.content}>
                <KatexMath math={token.content} block />
              </MathErrorBoundary>
            </span>
          );
        }
        if (token.type === 'image') {
          return <Picture key={i} src={token.content} />;
        }
        return (
          <MathErrorBoundary key={i} fallback={`$${token.content}$`}>
            <KatexMath math={token.content} />
          </MathErrorBoundary>
        );
      })}
    </span>
  );
}

export default memo(MathText);

/** Simple React Error Boundary for KaTeX rendering failures. */
class MathErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <span className="text-red-400 bg-red-50 px-1 rounded text-[11px] font-mono border border-red-200">
          {this.props.fallback}
        </span>
      );
    }
    return this.props.children;
  }
}
