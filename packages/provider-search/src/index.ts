export interface SearchRequest {
  query: string;
  mode: "quick" | "research" | "sourceCollection";
  limit: number;
}

export interface ResearchSource {
  id: string;
  title: string;
  url: string;
  domain: string;
  publishedAt?: string;
  accessedAt: string;
  excerpt?: string;
  relevance?: string;
}

export interface SearchResponse {
  demo: boolean;
  sources: ResearchSource[];
}

export interface SearchProvider {
  search(request: SearchRequest): Promise<SearchResponse>;
}

export class DemoSearchProvider implements SearchProvider {
  async search(request: SearchRequest): Promise<SearchResponse> {
    return {
      demo: true,
      sources: [
        {
          id: "demo_source_1",
          title: `Demo source for ${request.query}`,
          url: "https://example.com/zaru-demo-source",
          domain: "example.com",
          accessedAt: new Date().toISOString(),
          excerpt: "This is a labelled demo source. Configure a search provider for live research.",
          relevance: "Demonstrates the source artifact shape without external network calls."
        }
      ]
    };
  }
}
