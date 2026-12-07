export interface FloatingParticle {
  id: number
  x: number
  y: number
  symbol: string
  kind: 'heart' | 'snack' | 'ripple'
}

export interface PixiAppInstance {
  view: HTMLCanvasElement
  stage: { addChild: (child: unknown) => void }
  renderer: { resize: (w: number, h: number) => void }
  ticker?: { start: () => void; stop: () => void }
  start?: () => void
  stop?: () => void
  destroy: (removeView?: boolean, stageOptions?: boolean) => void
}

export interface PixiWindow {
  PIXI?: {
    Application: new (opts: Record<string, unknown>) => PixiAppInstance
    live2d?: {
      Live2DModel: {
        from: (
          url: string,
          opts?: Record<string, unknown>
        ) => Promise<{
          anchor: { set: (x: number, y: number) => void }
          scale: { set: (s: number) => void }
          x: number
          y: number
          width: number
          height: number
          expression: (name?: string) => void
          internalModel?: {
            originalWidth?: number
            originalHeight?: number
            coreModel?: {
              setParameterValueById: (id: string, val: number) => void
            }
          }
          destroy: () => void
        }>
      }
    }
  }
}

export type Live2DInstance = Awaited<
  ReturnType<NonNullable<NonNullable<PixiWindow['PIXI']>['live2d']>['Live2DModel']['from']>
>

export type ModelState = 'loading' | 'ready' | 'fallback'
