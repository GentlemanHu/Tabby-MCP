// Markdown files are bundled as plain text (webpack asset/source).
declare module '*.md' {
    const content: string;
    export default content;
}
