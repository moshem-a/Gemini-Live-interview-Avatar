
export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  isFinal: boolean;
  /** Milliseconds since recording start, when known. */
  offsetMs?: number;
}

export type VideoMode = 'none' | 'webcam' | 'screen';
