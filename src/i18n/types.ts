import type { ParseKeys, TFunction } from 'i18next'

import type { Namespace } from './resources'

/** 某个命名空间下合法的翻译键（嵌套路径用点号连接） */
export type TranslationKey<TNamespace extends Namespace> = ParseKeys<TNamespace>

/** 对应 `returnObjects: true` 的数组型翻译键 */
export type ArrayTranslationKey<TNamespace extends Namespace> = ParseKeys<
  TNamespace,
  { returnObjects: true }
>

/** 与 `useTranslation(ns)` 返回的 `t` 对应；ns 可以是单个或数组 */
export type Translate<TNamespaces extends Namespace | readonly Namespace[]> =
  TFunction<TNamespaces>
