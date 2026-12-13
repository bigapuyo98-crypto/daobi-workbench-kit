import { useFaveBurst, type FaveBurstRun } from '@daobi/workbench-kit'
// @ts-expect-error 控制器工厂仅供内部测试使用。
import { createFaveBurstController } from '@daobi/workbench-kit'
// @ts-expect-error 控制器注入选项不属于根公开类型。
import type { FaveBurstControllerOptions } from '@daobi/workbench-kit'

declare const host: HTMLElement
declare const glyph: HTMLElement
const burst = useFaveBurst()
const run: FaveBurstRun = burst.playSelect(host, glyph)
run.cancel()
const recoil: FaveBurstRun = burst.playDeselect(glyph)
await recoil.done

// @ts-expect-error 动效控制器不接受调用方注入选项。
useFaveBurst({ prefersReducedMotion: () => false })
// @ts-expect-error 即使空对象也不应成为可选配置入口。
useFaveBurst({})
