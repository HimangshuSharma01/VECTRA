import { isCodingProblemUrl } from './coding';
import { isExcalidrawUrl } from './excalidraw';

export type WebArchetype =
  | '3d-webgl'
  | 'photo-canvas'
  | 'video-timeline'
  | 'audio-daw'
  | 'diagram-whiteboard'
  | 'code-ide'
  | 'spreadsheet-grid'
  | 'rich-editor'
  | 'kanban-board'
  | 'data-table'
  | 'media-player'
  | 'general-web';

export interface WebDomSignals {
  hasCanvas?: boolean;
  hasWebGL?: boolean;
  hasCodeEditor?: boolean;
  hasRichText?: boolean;
  hasGrid?: boolean;
  hasVideo?: boolean;
  hasAudio?: boolean;
  hasDraggable?: boolean;
  hasTable?: boolean;
  hasFileInput?: boolean;
  hasSearchBox?: boolean;
  hasForm?: boolean;
}

export interface WebNicheEntry {
  id: number;
  niche: string;
  category: string;
  name: string;
  url: string;
  archetype: WebArchetype;
  sampleEditTask: string;
  /** Safe probe action for automated live testing (never submits real orders/posts). */
  safeProbe: 'canvas' | 'editor' | 'search' | 'scroll';
}

/**
 * 105 real, distinct public website niches covering editors, 3D rendering, CAD,
 * design, code IDEs, spreadsheets, docs, media, research, finance, travel,
 * developer tools, utilities, archives, and everyday web workflows.
 */
export const WEB_NICHES: WebNicheEntry[] = [
  // Editing, Design, 3D & Creative (1–20)
  { id: 1, niche: 'Whiteboard Diagramming', category: 'Editing & Design', name: 'Excalidraw', url: 'https://excalidraw.com', archetype: 'diagram-whiteboard', sampleEditTask: 'Draw an editable flowchart and rename the top box', safeProbe: 'canvas' },
  { id: 2, niche: 'Collaborative Canvas', category: 'Editing & Design', name: 'tldraw', url: 'https://www.tldraw.com', archetype: 'diagram-whiteboard', sampleEditTask: 'Place a rectangle and label it Architecture', safeProbe: 'canvas' },
  { id: 3, niche: 'Technical Diagramming', category: 'Editing & Design', name: 'draw.io', url: 'https://app.diagrams.net', archetype: 'diagram-whiteboard', sampleEditTask: 'Create a UML diagram and export as PNG', safeProbe: 'scroll' },
  { id: 4, niche: 'Code-to-Diagram Editor', category: 'Editing & Design', name: 'Mermaid Live', url: 'https://mermaid.live', archetype: 'code-ide', sampleEditTask: 'Edit the flowchart text and update the diagram', safeProbe: 'editor' },
  { id: 5, niche: 'Raster Photo Editor', category: 'Editing & Design', name: 'Photopea', url: 'https://www.photopea.com', archetype: 'photo-canvas', sampleEditTask: 'Crop the image, adjust brightness, and rename layer 1', safeProbe: 'canvas' },
  { id: 6, niche: 'Browser 3D Scene Editor', category: '3D & CAD', name: 'Three.js Editor', url: 'https://threejs.org/editor/', archetype: '3d-webgl', sampleEditTask: 'Add a box mesh, rotate it 45 degrees, and change its material color', safeProbe: 'canvas' },
  { id: 7, niche: 'WebGL Shader Studio', category: '3D & CAD', name: 'Shadertoy', url: 'https://www.shadertoy.com', archetype: '3d-webgl', sampleEditTask: 'Browse featured shaders and inspect GLSL code', safeProbe: 'scroll' },
  { id: 8, niche: '3D Model Showcase', category: '3D & CAD', name: 'Three.js Examples', url: 'https://threejs.org/examples/', archetype: '3d-webgl', sampleEditTask: 'Filter WebGL demos and open the orbit controls sample', safeProbe: 'search' },
  { id: 9, niche: 'Parametric 3D Gallery', category: '3D & CAD', name: 'Babylon.js Playground', url: 'https://playground.babylonjs.com', archetype: '3d-webgl', sampleEditTask: 'Edit the sphere position in the 3D scene script and run it', safeProbe: 'canvas' },
  { id: 10, niche: 'SVG Vector Editor', category: 'Editing & Design', name: 'Method Draw', url: 'https://editor.method.ac', archetype: 'photo-canvas', sampleEditTask: 'Draw a circle, resize it, and change fill color', safeProbe: 'canvas' },
  { id: 11, niche: 'Pixel Art Editor', category: 'Editing & Design', name: 'Piskel', url: 'https://www.piskelapp.com/p/create/sprite/', archetype: 'photo-canvas', sampleEditTask: 'Draw a pixel sprite and add an animation frame', safeProbe: 'canvas' },
  { id: 12, niche: 'Color Palette Generator', category: 'Editing & Design', name: 'Color Hunt', url: 'https://colorhunt.co', archetype: 'general-web', sampleEditTask: 'Filter dark color palettes and copy a hex code', safeProbe: 'scroll' },
  { id: 13, niche: 'CSS Gradient Studio', category: 'Editing & Design', name: 'CSS Gradient', url: 'https://cssgradient.io', archetype: 'photo-canvas', sampleEditTask: 'Adjust gradient angle and copy generated CSS', safeProbe: 'scroll' },
  { id: 14, niche: 'Open-Source Fonts', category: 'Editing & Design', name: 'Google Fonts', url: 'https://fonts.google.com', archetype: 'general-web', sampleEditTask: 'Search for Inter font and preview weights', safeProbe: 'search' },
  { id: 15, niche: 'Vector Icon Library', category: 'Editing & Design', name: 'Lucide Icons', url: 'https://lucide.dev/icons/', archetype: 'general-web', sampleEditTask: 'Search for camera icon and copy SVG', safeProbe: 'search' },
  { id: 16, niche: 'CSS Clip-Path Tool', category: 'Editing & Design', name: 'Clippy', url: 'https://bennettfeely.com/clippy/', archetype: 'photo-canvas', sampleEditTask: 'Select polygon preset and resize vertices', safeProbe: 'scroll' },
  { id: 17, niche: 'Bezier Curve Editor', category: 'Editing & Design', name: 'Cubic Bezier', url: 'https://cubic-bezier.com', archetype: 'photo-canvas', sampleEditTask: 'Drag the easing handles and copy the CSS transition', safeProbe: 'canvas' },
  { id: 18, niche: 'Audio Synthesizer', category: 'Audio & Video', name: 'Chrome Music Lab', url: 'https://musiclab.chromeexperiments.com/Song-Maker/', archetype: 'audio-daw', sampleEditTask: 'Toggle beat notes on the grid and press play', safeProbe: 'canvas' },
  { id: 19, niche: 'Video Transcoding Docs', category: 'Audio & Video', name: 'FFmpeg', url: 'https://ffmpeg.org', archetype: 'general-web', sampleEditTask: 'Open documentation and locate trim filter syntax', safeProbe: 'scroll' },
  { id: 20, niche: 'Web Design Gallery', category: 'Editing & Design', name: 'Awwwards', url: 'https://www.awwwards.com', archetype: 'media-player', sampleEditTask: 'Browse interactive site nominees', safeProbe: 'scroll' },

  // Writing, Docs, Markdown & Productivity (21–32)
  { id: 21, niche: 'Markdown Editor', category: 'Writing & Docs', name: 'Dillinger', url: 'https://dillinger.io', archetype: 'rich-editor', sampleEditTask: 'Edit the markdown heading and format a bullet list', safeProbe: 'editor' },
  { id: 22, niche: 'In-Browser Markdown Sync', category: 'Writing & Docs', name: 'StackEdit', url: 'https://stackedit.io/app', archetype: 'rich-editor', sampleEditTask: 'Write a structured document with bold headers', safeProbe: 'editor' },
  { id: 23, niche: 'Word Counter & Editor', category: 'Writing & Docs', name: 'WordCounter', url: 'https://wordcounter.net', archetype: 'rich-editor', sampleEditTask: 'Type draft text and check readability score', safeProbe: 'editor' },
  { id: 24, niche: 'Plain Text Diff Checker', category: 'Writing & Docs', name: 'Diffchecker', url: 'https://www.diffchecker.com', archetype: 'rich-editor', sampleEditTask: 'Paste original and edited text to compare differences', safeProbe: 'editor' },
  { id: 25, niche: 'Readability Grader', category: 'Writing & Docs', name: 'Hemingway App', url: 'https://hemingwayapp.com', archetype: 'rich-editor', sampleEditTask: 'Edit highlighted complex sentences into crisp prose', safeProbe: 'editor' },
  { id: 26, niche: 'Markdown Live Preview', category: 'Writing & Docs', name: 'Markdown Live Preview', url: 'https://markdownlivepreview.com', archetype: 'rich-editor', sampleEditTask: 'Replace heading text and add a code block', safeProbe: 'editor' },
  { id: 27, niche: 'Rich Text Demo (Quill)', category: 'Writing & Docs', name: 'Quill Editor', url: 'https://quilljs.com/docs/quickstart/', archetype: 'rich-editor', sampleEditTask: 'Format selected paragraph as bold and italic', safeProbe: 'scroll' },
  { id: 28, niche: 'LaTeX Equation Editor', category: 'Writing & Docs', name: 'CodeCogs Eq Editor', url: 'https://editor.codecogs.com', archetype: 'rich-editor', sampleEditTask: 'Edit a LaTeX integral formula and export SVG', safeProbe: 'editor' },
  { id: 29, niche: 'Text Case Converter', category: 'Writing & Docs', name: 'Convert Case', url: 'https://convertcase.net', archetype: 'rich-editor', sampleEditTask: 'Convert a paragraph to Title Case', safeProbe: 'editor' },
  { id: 30, niche: 'Spreadsheet Docs & Demo', category: 'Productivity', name: 'Handsontable', url: 'https://handsontable.com', archetype: 'spreadsheet-grid', sampleEditTask: 'Edit cell B2 and sort column C descending', safeProbe: 'scroll' },
  { id: 31, niche: 'Typing Speed Trainer', category: 'Productivity', name: 'Monkeytype', url: 'https://monkeytype.com', archetype: 'rich-editor', sampleEditTask: 'Start a 15-second typing test and switch theme', safeProbe: 'scroll' },
  { id: 32, niche: 'World Clock & Timezones', category: 'Productivity', name: 'Time.is', url: 'https://time.is', archetype: 'general-web', sampleEditTask: 'Compare local time with Tokyo and London', safeProbe: 'scroll' },

  // Code, Dev Tools, APIs & Cloud (33–54)
  { id: 33, niche: 'Frontend Code Playground', category: 'Code & Dev', name: 'JSFiddle', url: 'https://jsfiddle.net', archetype: 'code-ide', sampleEditTask: 'Edit the JS pane and click Run to preview output', safeProbe: 'scroll' },
  { id: 34, niche: 'Regex Tester', category: 'Code & Dev', name: 'Regex101', url: 'https://regex101.com', archetype: 'code-ide', sampleEditTask: 'Enter a regex pattern and verify test string matches', safeProbe: 'editor' },
  { id: 35, niche: 'JSON Formatter & Validator', category: 'Code & Dev', name: 'JSONLint', url: 'https://jsonlint.com', archetype: 'code-ide', sampleEditTask: 'Paste JSON, fix trailing comma, and validate', safeProbe: 'editor' },
  { id: 36, niche: 'JSON Visual Graph', category: 'Code & Dev', name: 'JSON Crack', url: 'https://jsoncrack.com', archetype: 'diagram-whiteboard', sampleEditTask: 'Open editor and inspect nested JSON nodes', safeProbe: 'scroll' },
  { id: 37, niche: 'Git Code Hosting', category: 'Code & Dev', name: 'GitHub', url: 'https://github.com', archetype: 'code-ide', sampleEditTask: 'Search repositories for browser automation agents', safeProbe: 'search' },
  { id: 38, niche: 'JavaScript Package Registry', category: 'Code & Dev', name: 'npm', url: 'https://www.npmjs.com', archetype: 'general-web', sampleEditTask: 'Search for esbuild package and inspect latest version', safeProbe: 'search' },
  { id: 39, niche: 'Python Package Registry', category: 'Code & Dev', name: 'PyPI', url: 'https://pypi.org', archetype: 'general-web', sampleEditTask: 'Search for fastapi package and copy pip command', safeProbe: 'search' },
  { id: 40, niche: 'Rust Crate Registry', category: 'Code & Dev', name: 'crates.io', url: 'https://crates.io', archetype: 'general-web', sampleEditTask: 'Search for tokio crate and check downloads', safeProbe: 'search' },
  { id: 41, niche: 'Web Dev Documentation', category: 'Code & Dev', name: 'MDN Web Docs', url: 'https://developer.mozilla.org/en-US/', archetype: 'general-web', sampleEditTask: 'Search for CanvasRenderingContext2D reference', safeProbe: 'search' },
  { id: 42, niche: 'Developer Q&A', category: 'Code & Dev', name: 'Stack Overflow', url: 'https://stackoverflow.com', archetype: 'general-web', sampleEditTask: 'Search TypeScript generic constraints answers', safeProbe: 'search' },
  { id: 43, niche: 'Browser Feature Matrix', category: 'Code & Dev', name: 'Can I use', url: 'https://caniuse.com', archetype: 'data-table', sampleEditTask: 'Search WebGPU browser support table', safeProbe: 'search' },
  { id: 44, niche: 'JWT Debugger', category: 'Code & Dev', name: 'jwt.io', url: 'https://jwt.io', archetype: 'code-ide', sampleEditTask: 'Decode a sample JWT header and inspect payload claims', safeProbe: 'editor' },
  { id: 45, niche: 'Base64 Encoder/Decoder', category: 'Code & Dev', name: 'Base64 Decode', url: 'https://www.base64decode.org', archetype: 'rich-editor', sampleEditTask: 'Paste a Base64 string and decode to UTF-8 text', safeProbe: 'editor' },
  { id: 46, niche: 'Cron Expression Builder', category: 'Code & Dev', name: 'Crontab Guru', url: 'https://crontab.guru', archetype: 'rich-editor', sampleEditTask: 'Edit the cron schedule to run weekdays at 9 AM', safeProbe: 'editor' },
  { id: 47, niche: 'TypeScript Playground', category: 'Code & Dev', name: 'TypeScript Playground', url: 'https://www.typescriptlang.org/play', archetype: 'code-ide', sampleEditTask: 'Edit the TypeScript snippet and inspect compiled JS', safeProbe: 'scroll' },
  { id: 48, niche: 'Rust Playground', category: 'Code & Dev', name: 'Rust Playground', url: 'https://play.rust-lang.org', archetype: 'code-ide', sampleEditTask: 'Edit main.rs and click Run', safeProbe: 'scroll' },
  { id: 49, niche: 'Go Playground', category: 'Code & Dev', name: 'Go Playground', url: 'https://go.dev/play/', archetype: 'code-ide', sampleEditTask: 'Format Go code and click Run', safeProbe: 'editor' },
  { id: 50, niche: 'Python Official Docs', category: 'Code & Dev', name: 'Python Docs', url: 'https://docs.python.org/3/', archetype: 'general-web', sampleEditTask: 'Search asyncio documentation', safeProbe: 'search' },
  { id: 51, niche: 'Linux Man Pages', category: 'Code & Dev', name: 'man7.org', url: 'https://man7.org/linux/man-pages/', archetype: 'general-web', sampleEditTask: 'Browse POSIX syscall reference', safeProbe: 'scroll' },
  { id: 52, niche: 'HTTP Status Reference', category: 'Code & Dev', name: 'httpstatuses.io', url: 'https://httpstatuses.io', archetype: 'general-web', sampleEditTask: 'Inspect 429 Too Many Requests specification', safeProbe: 'scroll' },
  { id: 53, niche: 'Web Standards Spec', category: 'Code & Dev', name: 'W3C', url: 'https://www.w3.org', archetype: 'general-web', sampleEditTask: 'Browse accessibility WCAG guidelines', safeProbe: 'scroll' },
  { id: 54, niche: 'Open Source License Guide', category: 'Code & Dev', name: 'Choose a License', url: 'https://choosealicense.com', archetype: 'general-web', sampleEditTask: 'Compare MIT and Apache 2.0 licenses', safeProbe: 'scroll' },

  // AI, Data, Research & Knowledge (55–68)
  { id: 55, niche: 'AI Model Hub', category: 'AI & Data', name: 'Hugging Face', url: 'https://huggingface.co', archetype: 'general-web', sampleEditTask: 'Search open-source vision models', safeProbe: 'search' },
  { id: 56, niche: 'Scientific Preprints', category: 'AI & Data', name: 'arXiv', url: 'https://arxiv.org', archetype: 'general-web', sampleEditTask: 'Search transformer browser agent papers', safeProbe: 'search' },
  { id: 57, niche: 'Biomedical Literature', category: 'AI & Data', name: 'PubMed', url: 'https://pubmed.ncbi.nlm.nih.gov', archetype: 'general-web', sampleEditTask: 'Search machine learning diagnostic studies', safeProbe: 'search' },
  { id: 58, niche: 'Encyclopedia', category: 'Reference', name: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Main_Page', archetype: 'general-web', sampleEditTask: 'Search for Computer vision and summarize sections', safeProbe: 'search' },
  { id: 59, niche: 'Open Dictionary', category: 'Reference', name: 'Wiktionary', url: 'https://en.wiktionary.org/wiki/Wiktionary:Main_Page', archetype: 'general-web', sampleEditTask: 'Look up etymology of algorithm', safeProbe: 'search' },
  { id: 60, niche: 'Global Data Charts', category: 'AI & Data', name: 'Our World in Data', url: 'https://ourworldindata.org', archetype: 'data-table', sampleEditTask: 'Explore global renewable energy chart', safeProbe: 'scroll' },
  { id: 61, niche: 'Math & Graph Calculator', category: 'AI & Data', name: 'Desmos Graphing', url: 'https://www.desmos.com/calculator', archetype: 'photo-canvas', sampleEditTask: 'Type y = sin(x) and zoom out to view waves', safeProbe: 'canvas' },
  { id: 62, niche: 'Geometry Construction', category: 'AI & Data', name: 'GeoGebra', url: 'https://www.geogebra.org/calculator', archetype: 'photo-canvas', sampleEditTask: 'Plot a quadratic function and label vertex', safeProbe: 'canvas' },
  { id: 63, niche: 'RFC Protocol Archive', category: 'Reference', name: 'RFC Editor', url: 'https://www.rfc-editor.org', archetype: 'general-web', sampleEditTask: 'Search HTTP/3 RFC specification', safeProbe: 'search' },
  { id: 64, niche: 'Public Domain Ebooks', category: 'Reference', name: 'Project Gutenberg', url: 'https://www.gutenberg.org', archetype: 'general-web', sampleEditTask: 'Search classic science books and open HTML version', safeProbe: 'search' },
  { id: 65, niche: 'Web Archive', category: 'Reference', name: 'Internet Archive', url: 'https://archive.org', archetype: 'media-player', sampleEditTask: 'Search historical computing magazines', safeProbe: 'search' },
  { id: 66, niche: 'Open Textbook Library', category: 'Education', name: 'OpenStax', url: 'https://openstax.org', archetype: 'general-web', sampleEditTask: 'Browse Calculus textbook chapters', safeProbe: 'scroll' },
  { id: 67, niche: 'Free Coding Curriculum', category: 'Education', name: 'freeCodeCamp', url: 'https://www.freecodecamp.org', archetype: 'code-ide', sampleEditTask: 'Browse JavaScript curriculum challenges', safeProbe: 'scroll' },
  { id: 68, niche: 'CS Reference Library', category: 'Education', name: 'MIT OpenCourseWare', url: 'https://ocw.mit.edu', archetype: 'general-web', sampleEditTask: 'Search Intro to Algorithms lectures', safeProbe: 'search' },

  // News, Forums, Community & Media (69–80)
  { id: 69, niche: 'Tech News Aggregator', category: 'News & Community', name: 'Hacker News', url: 'https://news.ycombinator.com', archetype: 'data-table', sampleEditTask: 'Open top story comments and scroll to key threads', safeProbe: 'scroll' },
  { id: 70, niche: 'Open Video Streaming', category: 'Media', name: 'YouTube', url: 'https://www.youtube.com', archetype: 'media-player', sampleEditTask: 'Search tutorials and toggle fullscreen playback', safeProbe: 'search' },
  { id: 71, niche: 'Tech Broadcast News', category: 'News & Community', name: 'BBC News', url: 'https://www.bbc.com/news', archetype: 'general-web', sampleEditTask: 'Open Technology section and scan headlines', safeProbe: 'scroll' },
  { id: 72, niche: 'Science Journalism', category: 'News & Community', name: 'Ars Technica', url: 'https://arstechnica.com', archetype: 'general-web', sampleEditTask: 'Browse AI and hardware reviews', safeProbe: 'scroll' },
  { id: 73, niche: 'Developer Blogging', category: 'News & Community', name: 'DEV Community', url: 'https://dev.to', archetype: 'rich-editor', sampleEditTask: 'Search TypeScript optimization posts', safeProbe: 'search' },
  { id: 74, niche: 'Software News & Tech', category: 'News & Community', name: 'TechCrunch', url: 'https://techcrunch.com', archetype: 'general-web', sampleEditTask: 'Read latest startup funding stories', safeProbe: 'scroll' },
  { id: 75, niche: 'Space Agency Portal', category: 'Science', name: 'NASA', url: 'https://www.nasa.gov', archetype: 'media-player', sampleEditTask: 'Search Webb telescope images', safeProbe: 'search' },
  { id: 76, niche: 'Physics Lab Portal', category: 'Science', name: 'CERN', url: 'https://home.cern', archetype: 'general-web', sampleEditTask: 'Browse particle physics news articles', safeProbe: 'scroll' },
  { id: 77, niche: 'Fine Art Museum', category: 'Culture', name: 'The Met Museum', url: 'https://www.metmuseum.org', archetype: 'media-player', sampleEditTask: 'Search open-access Renaissance paintings', safeProbe: 'search' },
  { id: 78, niche: 'Natural History Archive', category: 'Culture', name: 'Smithsonian', url: 'https://www.si.edu', archetype: 'general-web', sampleEditTask: 'Browse museum collections', safeProbe: 'scroll' },
  { id: 79, niche: 'Open-Source Maps', category: 'Maps & Travel', name: 'OpenStreetMap', url: 'https://www.openstreetmap.org', archetype: 'photo-canvas', sampleEditTask: 'Search a city and zoom into the street grid', safeProbe: 'search' },
  { id: 80, niche: 'Global Weather Forecasts', category: 'Weather & Maps', name: 'National Weather Service', url: 'https://www.weather.gov', archetype: 'general-web', sampleEditTask: 'Inspect forecast radar map', safeProbe: 'scroll' },

  // Security, Privacy, Utilities & Open Web (81–94)
  { id: 81, niche: 'Web Security Docs', category: 'Security', name: 'OWASP', url: 'https://owasp.org', archetype: 'general-web', sampleEditTask: 'Open OWASP Top Ten checklist', safeProbe: 'scroll' },
  { id: 82, niche: 'Digital Rights & Privacy', category: 'Privacy', name: 'EFF', url: 'https://www.eff.org', archetype: 'general-web', sampleEditTask: 'Browse privacy tool guides', safeProbe: 'scroll' },
  { id: 83, niche: 'CVE Vulnerability Feed', category: 'Security', name: 'NIST NVD', url: 'https://nvd.nist.gov', archetype: 'data-table', sampleEditTask: 'Search recent CVEs by keyword', safeProbe: 'scroll' },
  { id: 84, niche: 'SSL/TLS Documentation', category: 'Security', name: 'Let’s Encrypt', url: 'https://letsencrypt.org', archetype: 'general-web', sampleEditTask: 'Open certificate renewal docs', safeProbe: 'scroll' },
  { id: 85, niche: 'Linux Distribution', category: 'Software', name: 'Ubuntu', url: 'https://ubuntu.com', archetype: 'general-web', sampleEditTask: 'Navigate to desktop download requirements', safeProbe: 'scroll' },
  { id: 86, niche: 'Open-Source Browser', category: 'Software', name: 'Mozilla', url: 'https://www.mozilla.org/en-US/', archetype: 'general-web', sampleEditTask: 'Browse developer tools page', safeProbe: 'scroll' },
  { id: 87, niche: 'Open-Source Office Suite', category: 'Productivity', name: 'LibreOffice', url: 'https://www.libreoffice.org', archetype: 'general-web', sampleEditTask: 'Check Calc spreadsheet features', safeProbe: 'scroll' },
  { id: 88, niche: 'Open-Source 3D Software', category: '3D & CAD', name: 'Blender', url: 'https://www.blender.org', archetype: '3d-webgl', sampleEditTask: 'Open release notes and inspect rendering benchmarks', safeProbe: 'scroll' },
  { id: 89, niche: 'Open-Source Image Editor', category: 'Editing & Design', name: 'GIMP', url: 'https://www.gimp.org', archetype: 'photo-canvas', sampleEditTask: 'Open documentation on layer masks', safeProbe: 'scroll' },
  { id: 90, niche: 'Open-Source Video Editor', category: 'Audio & Video', name: 'Kdenlive', url: 'https://kdenlive.org', archetype: 'video-timeline', sampleEditTask: 'Inspect timeline editing shortcuts', safeProbe: 'scroll' },
  { id: 91, niche: 'Open-Source Audio Editor', category: 'Audio & Video', name: 'Audacity', url: 'https://www.audacityteam.org', archetype: 'audio-daw', sampleEditTask: 'Find noise reduction workflow docs', safeProbe: 'scroll' },
  { id: 92, niche: 'Open-Source Screen Recorder', category: 'Audio & Video', name: 'OBS Studio', url: 'https://obsproject.com', archetype: 'video-timeline', sampleEditTask: 'Open scene setup documentation', safeProbe: 'scroll' },
  { id: 93, niche: 'Open-Source Vector Tool', category: 'Editing & Design', name: 'Inkscape', url: 'https://inkscape.org', archetype: 'photo-canvas', sampleEditTask: 'Browse SVG path editing tutorials', safeProbe: 'scroll' },
  { id: 94, niche: 'Open-Source CAD Tool', category: '3D & CAD', name: 'FreeCAD', url: 'https://www.freecad.org', archetype: '3d-webgl', sampleEditTask: 'Open parametric sketching docs', safeProbe: 'scroll' },

  // Commerce, Finance, Games, Sports, Food & Misc (95–106)
  { id: 95, niche: 'Open Book Catalog', category: 'Books & Culture', name: 'Open Library', url: 'https://openlibrary.org', archetype: 'general-web', sampleEditTask: 'Search programming books by author', safeProbe: 'search' },
  { id: 96, niche: 'E-Commerce Books Sandbox', category: 'E-Commerce', name: 'Books to Scrape', url: 'https://books.toscrape.com', archetype: 'data-table', sampleEditTask: 'Browse Science category and compare prices', safeProbe: 'scroll' },
  { id: 97, niche: 'Quotes Archive', category: 'Reading', name: 'Quotes to Scrape', url: 'https://quotes.toscrape.com', archetype: 'general-web', sampleEditTask: 'Filter quotes by inspirational tag', safeProbe: 'scroll' },
  { id: 98, niche: 'HTTP API Sandbox', category: 'Code & Dev', name: 'HTTPBin', url: 'https://httpbin.org', archetype: 'general-web', sampleEditTask: 'Expand GET request section and inspect schema', safeProbe: 'scroll' },
  { id: 99, niche: 'JSON Placeholder API', category: 'Code & Dev', name: 'JSONPlaceholder', url: 'https://jsonplaceholder.typicode.com', archetype: 'general-web', sampleEditTask: 'Inspect /posts endpoint example payload', safeProbe: 'scroll' },
  { id: 100, niche: 'Open Chess Platform', category: 'Games & Strategy', name: 'Lichess', url: 'https://lichess.org', archetype: 'photo-canvas', sampleEditTask: 'Open board analysis editor and drag a pawn', safeProbe: 'scroll' },
  { id: 101, niche: 'Open-Source Database', category: 'Code & Dev', name: 'PostgreSQL', url: 'https://www.postgresql.org', archetype: 'general-web', sampleEditTask: 'Search SQL window functions docs', safeProbe: 'search' },
  { id: 102, niche: 'SQLite Reference', category: 'Code & Dev', name: 'SQLite', url: 'https://www.sqlite.org', archetype: 'general-web', sampleEditTask: 'Open SELECT syntax diagram page', safeProbe: 'scroll' },
  { id: 103, niche: 'Container Docs', category: 'Cloud & DevOps', name: 'Kubernetes', url: 'https://kubernetes.io', archetype: 'general-web', sampleEditTask: 'Search Deployment YAML documentation', safeProbe: 'search' },
  { id: 104, niche: 'Open Government Data', category: 'Public Data', name: 'Data.gov', url: 'https://www.data.gov', archetype: 'data-table', sampleEditTask: 'Search climate datasets catalog', safeProbe: 'search' },
  { id: 105, niche: 'Currency Rates Reference', category: 'Finance', name: 'ECB Exchange Rates', url: 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html', archetype: 'data-table', sampleEditTask: 'Read USD and INR reference rates from table', safeProbe: 'scroll' },
  { id: 106, niche: 'Example Standard Site', category: 'Baseline', name: 'Example Domain', url: 'https://example.com', archetype: 'general-web', sampleEditTask: 'Read page text and follow the information link', safeProbe: 'scroll' },
];

/**
 * Classifies ANY website URL — even a brand-new domain never seen before — into
 * a universal UI archetype using domain clues + optional live DOM signals.
 */
export function classifyWebArchetype(url?: string | null, signals?: WebDomSignals): WebArchetype {
  const u = (url || '').toLowerCase();

  // Highest-priority exact functional signals (works on random untested URLs!)
  if (signals?.hasCodeEditor || isCodingProblemUrl(u)) return 'code-ide';
  if (signals?.hasWebGL) return '3d-webgl';
  if (isExcalidrawUrl(u) || /(?:tldraw|diagrams\.net|draw\.io|miro\.com|whimsical|figjam|jsoncrack)/i.test(u)) {
    return 'diagram-whiteboard';
  }
  if (/(?:threejs\.org\/editor|babylonjs|spline\.design|tinkercad|onshape|sketchfab|blender|freecad|shadertoy|vectary|cad)/i.test(u)) {
    return '3d-webgl';
  }
  if (/(?:photopea|pixlr|figma\.com|canva\.com|method\.ac|piskel|desmos|geogebra|gimp|inkscape|lichess|clippy|cubic-bezier|openstreetmap)/i.test(u)) {
    return 'photo-canvas';
  }
  if (/(?:capcut|clipchamp|descript|veed\.io|runwayml|wevideo|kdenlive|obsproject|timeline|video-editor)/i.test(u)) {
    return 'video-timeline';
  }
  if (/(?:bandlab|soundtrap|audacity|song-maker|musiclab|audio-editor|audiomass|daw)/i.test(u)) {
    return 'audio-daw';
  }
  if (/(?:sheets\.google|airtable|excel|handsontable|spreadsheet|smartsheet|rows\.com)/i.test(u) || signals?.hasGrid) {
    return 'spreadsheet-grid';
  }
  if (/(?:trello|linear\.app|jira|asana|monday\.com|clickup|kanban|notion\.so\/.*board)/i.test(u) || signals?.hasDraggable) {
    return 'kanban-board';
  }
  if (/(?:codepen|jsfiddle|codesandbox|stackblitz|replit|regex101|jsonlint|jwt\.io|typescriptlang\.org\/play|play\.rust-lang|go\.dev\/play|mermaid\.live|github\.com|gitlab\.com|colab\.research|freecodecamp)/i.test(u)) {
    return 'code-ide';
  }
  if (/(?:docs\.google|notion\.so|dillinger|stackedit|hemingwayapp|wordcounter|diffchecker|overleaf|substack|medium\.com|wordpress|ghost\.org|markdownlivepreview|convertcase|crontab\.guru|codecogs|quilljs|base64decode|dev\.to)/i.test(u) || signals?.hasRichText) {
    return 'rich-editor';
  }
  if (/(?:youtube\.com|vimeo\.com|twitch\.tv|netflix\.com|archive\.org|awwwards|nasa\.gov|metmuseum)/i.test(u) || signals?.hasVideo) {
    return 'media-player';
  }
  if (signals?.hasCanvas) return 'photo-canvas';
  if (/(?:news\.ycombinator|nvd\.nist|caniuse|ourworldindata|data\.gov|ecb\.europa|books\.toscrape)/i.test(u) || signals?.hasTable) {
    return 'data-table';
  }
  return 'general-web';
}

/**
 * Teaches VECTRA universal cursor + keyboard editing skills for ANY site archetype,
 * including untested web-based editors, 3D apps, timelines, spreadsheets, and CMS tools.
 */
export function buildUniversalEditingPlaybook(
  archetype: WebArchetype,
  hostOs: 'mac' | 'windows' | 'linux' | 'chromeos' = 'mac'
): string {
  const mod = hostOs === 'mac' ? 'Cmd' : 'Ctrl';
  const common = `UNIVERSAL EDITING (${archetype}): Work like a careful power user — click to focus, make small verifiable edits, use ${mod}+Z to undo mistakes, ${mod}+S to save when editing docs/projects, and verify every change on the next screenshot before moving on.`;

  switch (archetype) {
    case '3d-webgl':
      return `${common} 3D/WebGL editor: Orbit with mouse drag on empty canvas; pan with right-drag or Shift+drag; zoom with scroll wheel. Select objects by clicking them in the Scene/Outliner panel first (more reliable than 3D raycast clicks). Use toolbar Translate/Rotate/Scale tools (or W/E/R or G/R/S) and edit exact numeric X/Y/Z fields in the Inspector/Properties panel whenever available.`;
    case 'photo-canvas':
      return `${common} Canvas/Photo editor: Pick the active tool (Move V, Select/Marquee, Crop C, Brush B, Text T, Shape) from the toolbar BEFORE dragging on canvas. Use the Layers panel to select, hide, or double-click-rename layers. Edit exact width/height/opacity/color via numeric inspector inputs; zoom with ${mod}+/- or Fit view; export via File -> Export.`;
    case 'video-timeline':
      return `${common} Video/Timeline editor: Use Space to play/pause, ArrowLeft/ArrowRight to step frames, J/K/L to shuttle, and S or ${mod}+B to split at the playhead. Drag clip left/right handles to trim duration, double-click clips or text tracks to edit captions/titles, and verify rendered preview before clicking Export.`;
    case 'audio-daw':
      return `${common} Audio/DAW editor: Space toggles play/pause. Click/drag timeline regions to select or trim; use Gain/Mute/Solo controls per track; double-click track headers to rename; apply effects via menu and check waveform update before exporting.`;
    case 'diagram-whiteboard':
      return `${common} Whiteboard/Diagram editor: Prefer draw_shapes on Excalidraw and draw.io/diagrams.net (VECTRA emits native editable vector shapes/logic gates instead of flat images); on other whiteboards pick Shape/Text/Arrow tools, place nodes spaced apart, double-click shapes to edit labels, press Escape to deselect groups before single-element drags, and use Fit zoom to verify everything is visible.`;
    case 'code-ide':
      return `${common} Code/IDE editor: Target role="code_editor" (Monaco/Ace/CodeMirror) with atomic clear+type to preserve exact indentation. Use ${mod}+F to find, ${mod}+/ to toggle comments, Run/Build/Test buttons to verify output, and read compiler/console errors before retrying.`;
    case 'spreadsheet-grid':
      return `${common} Spreadsheet/Grid: Click a cell once to select, double-click or press F2 to edit inline, press Tab to move right or Enter to commit downward. Use the formula bar for formulas (=SUM(...)), Sort/Filter headers before scanning rows, and Shift+Arrow to extend selections.`;
    case 'rich-editor':
      return `${common} Rich-text/Document editor: Click inside the editor body before typing. Use ${mod}+A to select all, ${mod}+B/I/U for bold/italic/underline, ${mod}+K for links, ${mod}+F/${mod}+H for find/replace, and toolbar dropdowns for headings/lists. Always verify text actually appeared inside the document (not a search bar).`;
    case 'kanban-board':
      return `${common} Kanban/PM board: Drag cards cleanly from source card center to destination column body. Click a card to open its modal editor for descriptions, assignees, labels, and due dates, then save/close before checking the updated board.`;
    case 'data-table':
      return `${common} Data table/CRM: Use Search/Filter/Sort controls FIRST instead of scrolling endlessly. Click row cells or Edit icons for inline updates; check pagination controls if matching items are not on page 1.`;
    case 'media-player':
      return `${common} Media/Video site: Space or k toggles play/pause, m mutes, f toggles fullscreen. Use search/playlist index before scrolling; never click the video element itself to dismiss overlays (target the overlay's own close button).`;
    case 'general-web':
    default:
      return `${common} Any untested website: First read the DOM list & screenshot to identify primary navigation, search bar, forms, modals, and Edit/Save buttons. Use controlled clear+type for inputs, wait one turn after autocomplete dropdowns, press Escape to dismiss blocking popups, and pause for user confirmation before irreversible sends, deletes, or purchases.`;
  }
}

export interface TaskEtaEstimate {
  totalMs: number;
  label: string;
  tier: 'instant' | 'quick' | 'short' | 'medium' | 'long' | 'marathon';
}

/** Formats milliseconds like a clear download-style ETA ("~6s", "~4 min", "~1 hr 20 min", "~15 hr"). */
export function formatEta(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  if (safe < 5_000) return '~3s';
  if (safe < 60_000) return `~${Math.round(safe / 1000)}s`;
  const totalMin = Math.round(safe / 60_000);
  if (totalMin < 60) return `~${totalMin} min`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours >= 10 || mins === 0) return `~${hours} hr`;
  return `~${hours} hr ${mins} min`;
}

/**
 * Estimates probable task completion time (download-style ETA) for both quick local
 * commands (Excalidraw / navigation -> seconds) and huge unattended editing or build
 * jobs (minutes to hours).
 */
export function estimateTaskEta(opts: {
  goal: string;
  archetype?: WebArchetype;
  stepCount?: number;
  stepsDone?: number;
  avgStepMs?: number;
  isFastLocal?: boolean;
}): TaskEtaEstimate {
  const g = opts.goal.trim().toLowerCase();
  if (opts.isFastLocal) {
    return { totalMs: 2_500, label: '~2s', tier: 'instant' };
  }

  // Detect explicit huge / unattended multi-item / full-project / long-running scopes
  const isHugeBatch =
    /\b(\d{3,}|hundreds?\s+of|all\s+1\d\d|entire\s+(?:video|movie|feature\s+film|documentary|course|codebase|website|app|database|catalog|book)|full\s+(?:movie|feature|app|website|course|redesign|audit|migration)|hour[s]?|overnight|while\s+i\s+sleep)\b/i.test(
      g
    );
  const isLargeProject =
    /\b(render\s+(?:a\s+)?3d|3d\s+(?:scene|animation|model|render)|edit\s+(?:a|the|this)?\s*(?:video|footage|podcast|song|track|photo\s+album)|color\s+grade|build\s+(?:a\s+)?(?:full|complete)\s+|refactor\s+(?:the\s+)?(?:whole|entire|all)|test\s+(?:100|every|all)|create\s+(?:a\s+)?(?:presentation|pitch\s+deck|10\+|20\+)\s+slides?)\b/i.test(
      g
    );
  const isMediumTask =
    opts.archetype === '3d-webgl' ||
    opts.archetype === 'video-timeline' ||
    opts.archetype === 'audio-daw' ||
    opts.archetype === 'photo-canvas' ||
    opts.archetype === 'code-ide' ||
    /\b(leetcode|solve|debug|edit|trim|crop|caption|spreadsheet|table|multi[- ]step|workflow|compare\s+all|write\s+(?:an?\s+)?(?:article|report|essay|notes))\b/i.test(
      g
    );

  const steps = Math.max(1, opts.stepCount ?? 1);
  const done = Math.max(0, Math.min(steps, opts.stepsDone ?? 0));
  const remainingSteps = Math.max(1, steps - done);

  // If we already have real measured step duration on this run, extrapolate remaining steps cleanly!
  if (done >= 2 && opts.avgStepMs && opts.avgStepMs > 500) {
    const estMs = Math.max(3_000, remainingSteps * opts.avgStepMs);
    const tier: TaskEtaEstimate['tier'] =
      estMs < 15_000
        ? 'quick'
        : estMs < 120_000
          ? 'short'
          : estMs < 900_000
            ? 'medium'
            : estMs < 7_200_000
              ? 'long'
              : 'marathon';
    return { totalMs: estMs, label: formatEta(estMs), tier };
  }

  if (isHugeBatch) {
    const hoursMatch = g.match(/\b(\d{1,2})\s*(?:hr|hour)s?\b/);
    const ms = hoursMatch
      ? Math.max(3_600_000, Number(hoursMatch[1]) * 3_600_000 * 0.5)
      : 4 * 3_600_000;
    return { totalMs: ms, label: formatEta(ms), tier: 'marathon' };
  }
  if (isLargeProject) {
    const ms = 12 * 60_000;
    return { totalMs: ms, label: formatEta(ms), tier: 'long' };
  }
  if (opts.archetype === 'diagram-whiteboard' && steps <= 2) {
    return { totalMs: 4_000, label: '~4s', tier: 'instant' };
  }
  if (isMediumTask || steps >= 4) {
    const ms = Math.max(45_000, steps * 22_000);
    const tier: TaskEtaEstimate['tier'] = ms >= 180_000 ? 'medium' : 'short';
    return { totalMs: ms, label: formatEta(ms), tier };
  }
  const ms = Math.max(6_000, steps * 7_500);
  return { totalMs: ms, label: formatEta(ms), tier: ms < 15_000 ? 'quick' : 'short' };
}
