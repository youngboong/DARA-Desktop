import React, { useEffect, useMemo, useState } from 'react';
import { graphql } from "gatsby"
import Layout, { BREAK_POINT } from '../components/Layout';
import 'github-markdown-css/github-markdown.css';
import styled from 'styled-components';

// From this window width the contents list stands beside the text column (1366 px windows included).
const WIDE = 1280;

const DocPage = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 760px);
  justify-content: center;

  .markdown-body {
    min-width: 0;
    font-size: var(--dara-font-14);
    color: var(--dara-text);
    background: transparent;
  }
  .markdown-body h1 { font-size: var(--dara-font-20); }
  .markdown-body h2 { font-size: var(--dara-font-16); }
  .markdown-body h3 { font-size: var(--dara-font-14); }
  .markdown-body h1, .markdown-body h2 { border-bottom-color: var(--dara-border); }
  .markdown-body a { color: var(--dara-accent); }
  .markdown-body a:hover { color: var(--dara-accent-hover); }
  /* A link to a heading leaves a little room above it. */
  .markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4 { scroll-margin-top: var(--dara-space-4); }
  .markdown-body p, .markdown-body li { line-height: 1.6; max-width: 66ch; }
  .markdown-body table th, .markdown-body table td { border-color: var(--dara-border); }
  .markdown-body table tr { border-top-color: var(--dara-border); }
  .markdown-body table tr:nth-child(2n) { background-color: var(--dara-surface-sunken); }
  .markdown-body code { border-radius: var(--dara-radius); }
  /* Code wraps inside the column instead of scrolling sideways. */
  .markdown-body pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: var(--dara-font-13);
    background: var(--dara-surface-sunken);
    border: 1px solid var(--dara-border);
    border-radius: var(--dara-radius);
  }
  .markdown-body pre > code { white-space: inherit; overflow-wrap: inherit; }

  .dara-doc-toc {
    margin-bottom: var(--dara-space-5);
    padding-bottom: var(--dara-space-3);
    border-bottom: 1px solid var(--dara-border);
    font-size: var(--dara-font-13);
  }
  .dara-doc-toc-title {
    margin-bottom: var(--dara-space-1);
    font-size: var(--dara-font-12);
    font-weight: 600;
    color: var(--dara-text-secondary);
  }
  .dara-doc-toc ul {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--dara-space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .dara-doc-toc a {
    display: block;
    padding: 2px 0;
    color: var(--dara-text-secondary);
  }
  .dara-doc-toc a:hover { color: var(--dara-accent); }
  .dara-doc-toc a[aria-current] { color: var(--dara-text); font-weight: 600; }

  @media (min-width: ${WIDE}px) {
    /* The text column stays in the middle; the list keeps to the right margin while the page scrolls. */
    grid-template-columns: minmax(0, 1fr) minmax(0, 760px) minmax(0, 1fr);
    .markdown-body { grid-column: 2; grid-row: 1; }
    .dara-doc-toc {
      grid-column: 3;
      grid-row: 1;
      align-self: start;
      position: sticky;
      top: var(--dara-space-4);
      max-width: 224px;
      max-height: calc(100vh - 2 * var(--dara-space-4));
      overflow-y: auto;
      margin: 0 0 0 var(--dara-space-6);
      padding: 0;
      border-bottom: 0;
    }
    .dara-doc-toc ul { display: block; }
  }

  @media (max-width: ${BREAK_POINT}px) {
    .markdown-body h1, .markdown-body h2 {
      border-bottom: none;
      padding-bottom: 0.1em;
      margin-bottom: 8px;
    }
  }
`;

// One id rule for every heading, as GitHub writes them: the heading text in lower case, punctuation
// dropped, each space a hyphen, "-1", "-2" for a repeat (so /tutorial#result-confidence lands).
const slug = inner => inner.replace(/<[^>]*>|&[^;\s]*;/g, '').trim().toLowerCase()
  .replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');

function withHeadingIds(html) {
  const used = {};
  const contents = [];
  const body = html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_, level, inner) => {
    const base = slug(inner) || 'section';
    const count = used[base] || 0;
    used[base] = count + 1;
    const id = count ? `${base}-${count}` : base;
    if (level === '2') contents.push({ id, html: inner });
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });
  return { body, contents };
}

// The section being read: the last heading above the top quarter of the window (at the end of the
// page, the last one in view). Only the contents list uses it.
function useCurrentSection(contents) {
  const [current, setCurrent] = useState(null);
  useEffect(() => {
    const heads = contents.map(item => document.getElementById(item.id)).filter(Boolean);
    if (!heads.length) return undefined;
    let frame = 0;
    const linked = () => {
      try {
        return window.location.hash ? document.getElementById(decodeURIComponent(window.location.hash.slice(1))) : null;
      } catch (error) {
        return null; // a malformed address names no heading
      }
    };
    const update = () => {
      frame = 0;
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      // The linked heading (contents, a task page's "?") stays marked while it is in the top quarter,
      // or anywhere in view at the page end (where the last sections cannot reach the top).
      const target = linked();
      const linkedTop = target ? target.getBoundingClientRect().top : NaN;
      const limit = atEnd ? window.innerHeight : window.innerHeight / 4;
      const line = linkedTop >= 0 && linkedTop < limit ? linkedTop : limit;
      let id = null;
      heads.forEach(head => { if (head.getBoundingClientRect().top <= line) id = head.id; });
      setCurrent(id);
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    // A link to a section already in view at the page end scrolls nothing.
    window.addEventListener('hashchange', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('hashchange', onScroll);
      window.cancelAnimationFrame(frame);
    };
  }, [contents]);
  return current;
}

export default function Template({ data }) {
  const { markdownRemark } = data;
  const { frontmatter, html } = markdownRemark;
  const { body, contents } = useMemo(() => withHeadingIds(html), [html]);
  const current = useCurrentSection(contents);
  return (
    <Layout hasSider={frontmatter.hasSider} title={frontmatter.title}>
      <DocPage>
        {contents.length ? (
          <nav className="dara-doc-toc" aria-labelledby="dara-doc-toc-title">
            <div id="dara-doc-toc-title" className="dara-doc-toc-title">Contents</div>
            <ul>
              {contents.map(item => (
                <li key={item.id}>
                  <a href={`#${item.id}`} aria-current={item.id === current ? 'location' : undefined}
                    dangerouslySetInnerHTML={{ __html: item.html }} />
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div className="markdown-body" dangerouslySetInnerHTML={{ __html: body }} />
      </DocPage>
    </Layout>
  )
}

export const pageQuery = graphql`
  query ($slug: String) {
    markdownRemark(frontmatter: { slug: { eq: $slug } }) {
      html
      frontmatter {
        slug
        hasSider
        title
      }
    }
  }
`
