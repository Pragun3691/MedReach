import { useState } from 'react'

function ArticleCoverImageInner({
  src,
  alt,
  lazy,
  containerClassName,
  imageClassName,
  fallback,
  testId,
}) {
  const [hasError, setHasError] = useState(false)

  if (hasError) {
    return fallback
  }

  return (
    <div className={containerClassName}>
      <img
        alt={alt}
        className={imageClassName}
        data-testid={testId}
        loading={lazy ? 'lazy' : undefined}
        onError={() => setHasError(true)}
        src={src}
      />
    </div>
  )
}

export function ArticleCoverImage({
  hasCoverImage,
  src,
  alt,
  imageKey,
  lazy = false,
  containerClassName = '',
  imageClassName = 'h-full w-full object-cover',
  fallback = null,
  testId = 'article-cover-image',
}) {
  if (!hasCoverImage || !src) {
    return fallback
  }

  const resolvedKey = imageKey ?? src

  return (
    <ArticleCoverImageInner
      alt={alt}
      containerClassName={containerClassName}
      fallback={fallback}
      imageClassName={imageClassName}
      key={resolvedKey}
      lazy={lazy}
      src={src}
      testId={testId}
    />
  )
}
