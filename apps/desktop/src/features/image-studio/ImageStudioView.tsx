import { useState } from "react";
import { Copy, Download, ImagePlus, Star } from "lucide-react";

const presets = [
  "1:1",
  "4:5",
  "3:4",
  "16:9",
  "9:16",
  "YouTube thumbnail",
  "Instagram post",
  "Instagram story",
  "Reels cover"
];

export function ImageStudioView() {
  const [prompt, setPrompt] = useState(
    "Cinematic study assistant launch thumbnail, readable title-safe area"
  );
  const [selectedPreset, setSelectedPreset] = useState("16:9");
  const [generations, setGenerations] = useState([
    {
      id: "demo_image_1",
      generationNumber: 1,
      prompt: "Demo thumbnail board placeholder",
      favourite: true
    }
  ]);

  function createDemoGeneration() {
    setGenerations((items) => [
      {
        id: `demo_image_${items.length + 1}`,
        generationNumber: items.length + 1,
        prompt,
        favourite: false
      },
      ...items
    ]);
  }

  return (
    <section className="content-view image-studio">
      <header>
        <p className="eyebrow">Image Studio</p>
        <h1>Persistent visual board</h1>
        <p className="muted">
          Provider generation is labelled demo until credentials are configured. Imports and board
          management remain local.
        </p>
      </header>
      <div className="image-controls">
        <textarea
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          aria-label="Image prompt"
        />
        <div className="preset-row">
          {presets.map((preset) => (
            <button
              key={preset}
              className={selectedPreset === preset ? "active" : ""}
              onClick={() => setSelectedPreset(preset)}
            >
              {preset}
            </button>
          ))}
        </div>
        <button className="primary-action" onClick={createDemoGeneration}>
          <ImagePlus size={16} />
          Generate demo placeholder
        </button>
      </div>
      <div className="thumbnail-board">
        {generations.map((generation) => (
          <article key={generation.id} className="thumbnail-card">
            <div className="thumbnail-preview">
              <span>{generation.generationNumber}</span>
              <strong>ZARU STUDY</strong>
              <small>{selectedPreset}</small>
            </div>
            <p>{generation.prompt}</p>
            <footer>
              <button aria-label="Favourite generation">
                <Star size={15} fill={generation.favourite ? "currentColor" : "none"} />
              </button>
              <button aria-label="Duplicate generation">
                <Copy size={15} />
              </button>
              <button aria-label="Export generation">
                <Download size={15} />
              </button>
            </footer>
          </article>
        ))}
      </div>
    </section>
  );
}
