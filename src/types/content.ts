// Shapes of what the backend sends. See src/lib/backend.ts.

export interface About {
  name: string;
  fullName?: string;
  role: string;
  tagline: string;
  bio: string;
  philosophy: string;
  typewriter: string[];
}

export interface Tag {
  label: string;
  color: 'amber' | 'cyan' | 'green' | 'purple' | 'red' | 'default';
}

export interface Social {
  label: string;
  href: string;
  icon: string;
  external: boolean;
}

export interface Computer {
  id: string;
  name: string;
  os: string;
  role: string;
  color: string;
  specs: { label: string; value: string }[];
}

export interface Tool {
  name: string;
  icon: string;
  href?: string;
}

export interface FaqEntry {
  q: string;
  /** May contain HTML: links and the #client-ip span */
  a: string;
}

export interface LinkCategory {
  name: string;
  items: { label: string; href: string; description?: string }[];
}

export interface LogEntry {
  date: string;
  message: string;
}

export interface Content {
  about: About;
  tags: Tag[];
  socials: Social[];
  rigs: Computer[];
  tools: Tool[];
  faq: FaqEntry[];
  links: LinkCategory[];
  logs: LogEntry[];
  /** What the AI may do now; an older backend does not send it */
  features?: { translate: boolean; chat: boolean; languages: string[] };
}

export interface Project {
  slug: string;
  name: string;
  tagline: string;
  description: string;
  highlights: string[];
  stack: string[];
  repo?: string;
  extraRepo?: string;
  live?: string;
  image?: string;
  /** YYYY-MM-DD */
  date?: string;
  cover?: { url: string; alt: string };
  hasDoc: boolean;
}

export interface ProjectDetail extends Project {
  /** Markdown */
  doc?: string;
}

export interface PostSummary {
  slug: string;
  title: string;
  description: string;
  pubDate?: string;
  image?: { url: string; alt: string };
}

export interface Post extends PostSummary {
  author?: string;
  /** Markdown */
  body: string;
}
