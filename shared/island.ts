export type IslandRoute = '/chat' | '/ai' | '/export'
export type IslandProgress = { phase: string; current: number; total: number }
export type IslandSong = {
  titleOnly?: boolean; title: string; artist: string; player: string; cover: string
  duration: number; position: number; updated: number; playing: boolean; rate: number
}
export type IslandStandby = { id: string; progress: IslandProgress | null; song?: IslandSong | null }
