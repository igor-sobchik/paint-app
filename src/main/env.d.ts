// Vite's ?raw imports (the capture helper's C# source is bundled as a string).
declare module '*?raw' {
  const content: string
  export default content
}
