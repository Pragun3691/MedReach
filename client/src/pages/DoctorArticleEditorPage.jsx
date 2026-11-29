import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { ArticleConfirmDialog } from '../components/ArticleConfirmDialog.jsx'
import { ArticleMarkdownRenderer } from '../components/ArticleMarkdownRenderer.jsx'
import { ArticleStatusBadge } from '../components/ArticleStatusBadge.jsx'
import { DoctorArticleCoverSection } from '../components/DoctorArticleCoverSection.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import {
  createDoctorArticleDraft,
  getDoctorArticle,
  listArticleCategories,
  listDoctorArticles,
  removeDoctorArticleCover,
  submitDoctorArticle,
  updateDoctorArticle,
  uploadDoctorArticleCover,
  withdrawDoctorArticle,
} from '../lib/articleApi.js'
import {
  buildCreateDraftPayload,
  buildPatchArticlePayload,
  hasUnsavedArticleChanges,
  toFormSnapshot,
  unicodeLength,
  validateArticleComplete,
  validateArticleDraft,
} from '../lib/articleValidation.js'

const EDITABLE_STATUSES = new Set(['draft', 'rejected', 'published'])
const KNOWN_FORM_FIELDS = new Set(['categoryId', 'language', 'title', 'summary', 'bodyMarkdown', 'coverImageAlt'])

const COVER_ERROR_MESSAGES = {
  COVER_IMAGE_TOO_LARGE: 'Cover image must be 2 MiB or smaller.',
  COVER_IMAGE_EMPTY: 'Cover image file cannot be empty.',
  COVER_IMAGE_INVALID: 'Uploaded file is not a valid JPEG, PNG, or WebP image.',
  COVER_IMAGE_UNSUPPORTED_FORMAT: 'Cover image must be a JPEG, PNG, or WebP file.',
  COVER_IMAGE_DIMENSIONS_EXCEEDED: 'Cover image dimensions must be at most 4096 x 4096 pixels.',
  COVER_IMAGE_ANIMATED_NOT_ALLOWED: 'Animated or multi-frame cover images are not supported.',
  COVER_UPLOAD_BUSY: 'Too many cover uploads are currently in progress. Please wait a moment and try again.',
  COVER_STORAGE_UNAVAILABLE: 'Cover image storage is currently unavailable in this environment. You can still edit and save article text.',
  COVER_UPLOAD_OUTCOME_UNCERTAIN: 'Unable to confirm whether the cover upload completed. Reload the latest article version before trying again.',
  COVER_REMOVAL_OUTCOME_UNCERTAIN: 'Unable to confirm whether the cover removal completed. Reload the latest article version before trying again.',
  ARTICLE_CONFLICT: 'This article has changed on the server. Reload the latest version before making further changes.',
}

const SAFE_RETRYABLE_5XX_CODES = new Set(['COVER_STORAGE_UNAVAILABLE', 'COVER_UPLOAD_BUSY'])

function isUncertainCoverError(err) {
  if (!err?.status) return true
  if (err.code === 'COVER_UPLOAD_OUTCOME_UNCERTAIN' || err.code === 'COVER_REMOVAL_OUTCOME_UNCERTAIN') {
    return true
  }
  return err.status >= 500 && !SAFE_RETRYABLE_5XX_CODES.has(err.code)
}

function formatCoverErrorMessage(err) {
  if (err?.code && COVER_ERROR_MESSAGES[err.code]) {
    return COVER_ERROR_MESSAGES[err.code]
  }
  if (!err?.status) {
    return 'Network error while updating the cover image. Reload the article to verify its latest state before retrying.'
  }
  if (err.status >= 500) {
    return 'Unexpected server error while updating the cover image. Reload the latest article version before retrying.'
  }
  return err?.message || 'Could not update the cover image.'
}

function formatDateTime(value) {
  if (!value) return null
  return new Date(value).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }) + ' IST'
}

function mapValidationDetails(details) {
  if (!Array.isArray(details)) return {}
  const mapped = {}
  for (const detail of details) {
    const rawField = detail?.field ?? detail?.path?.[0]
    if (typeof rawField === 'string' && KNOWN_FORM_FIELDS.has(rawField) && detail?.message && !mapped[rawField]) {
      mapped[rawField] = detail.message
    }
  }
  return mapped
}

function isAuthOrAccessError(err) {
  return (
    err?.status === 401
    || err?.status === 403
    || err?.status === 404
    || err?.code === 'DOCTOR_NOT_APPROVED'
    || err?.code === 'ACCOUNT_DISABLED'
    || err?.code === 'ROLE_FORBIDDEN'
    || err?.code === 'AUTHENTICATION_REQUIRED'
    || err?.code === 'ARTICLE_NOT_FOUND'
  )
}

function formatMutationFailureMessage(err, action) {
  const baseMessage = err?.message || 'Request failed.'
  if (err?.status) return baseMessage

  if (action === 'create') {
    return `${baseMessage} Your draft may have been created on the server — check My Health Articles before retrying.`
  }
  if (action === 'submit') {
    return `${baseMessage} Your submission may have succeeded on the server — reload the article before retrying.`
  }
  return `${baseMessage} The change may have been applied on the server — reload the article to verify its latest state before retrying.`
}

const EDITOR_OUTCOME_NOTICES = {
  draft_created: 'Draft created.',
  submitted: 'Article submitted for admin review.',
}

const EDITOR_OUTCOME_ERRORS = {
  draft_saved_submit_failed: 'Your draft was saved, but submission could not be completed. Review your draft and submit again.',
}

function DoctorArticleEditorSession() {
  const { id: routeArticleId } = useParams()
  const isNewMode = !routeArticleId
  const navigate = useNavigate()
  const location = useLocation()

  const [categoryReloadToken, setCategoryReloadToken] = useState(0)
  const [categoryState, setCategoryState] = useState({ token: -1, items: [], error: null })

  const [eligibilityReloadToken, setEligibilityReloadToken] = useState(0)
  const [eligibilityState, setEligibilityState] = useState({ token: -1, verified: false, error: null })

  const [reloadToken, setReloadToken] = useState(0)
  const routeKey = isNewMode ? `new:${eligibilityReloadToken}` : `${routeArticleId}:${reloadToken}`

  const [articleState, setArticleState] = useState({ key: null, article: null, error: null })
  const [formState, setFormState] = useState({ key: null, values: toFormSnapshot(null) })
  const [uiState, setUiState] = useState({
    key: null,
    fieldErrors: {},
    actionError: null,
    notice: '',
    confirmMode: null,
    confirmError: '',
  })

  const [pendingAction, setPendingAction] = useState(null)
  const [mobilePane, setMobilePane] = useState('write')
  const [coverSelectionResetToken, setCoverSelectionResetToken] = useState(0)
  const pendingCoverUploadRef = useRef(null)

  const isMountedRef = useRef(true)
  const mutatingRef = useRef(false)
  const activeOperationIdRef = useRef(0)
  const activeRouteKeyRef = useRef(routeKey)
  const activeArticleRequestIdRef = useRef(0)
  const activeCategoryRequestIdRef = useRef(0)
  const activeEligibilityRequestIdRef = useRef(0)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    activeRouteKeyRef.current = routeKey
  }, [routeKey])

  const categoriesLoading = categoryState.token !== categoryReloadToken
  const categories = categoryState.items
  const categoriesError = categoryState.token === categoryReloadToken ? categoryState.error : null

  const eligibilityLoading = isNewMode && eligibilityState.token !== eligibilityReloadToken
  const eligibilityVerified = !isNewMode || (eligibilityState.token === eligibilityReloadToken && eligibilityState.verified)
  const eligibilityError = isNewMode && eligibilityState.token === eligibilityReloadToken ? eligibilityState.error : null

  const loading = isNewMode ? eligibilityLoading : articleState.key !== routeKey
  const article = !isNewMode && articleState.key === routeKey ? articleState.article : null
  const loadError = isNewMode
    ? eligibilityError
    : articleState.key === routeKey
      ? articleState.error
      : null

  const form = formState.key === routeKey ? formState.values : toFormSnapshot(article)
  const fieldErrors = useMemo(() => (uiState.key === routeKey ? uiState.fieldErrors : {}), [routeKey, uiState])
  const actionError = uiState.key === routeKey ? uiState.actionError : null
  const initialOutcome = typeof location.state?.editorOutcome === 'string' ? location.state.editorOutcome : null
  const notice = uiState.key === routeKey
    ? uiState.notice
    : (initialOutcome ? (EDITOR_OUTCOME_NOTICES[initialOutcome] ?? '') : '')
  const navErrorMessage = uiState.key !== routeKey && initialOutcome
    ? (EDITOR_OUTCOME_ERRORS[initialOutcome] ?? '')
    : ''
  const effectiveActionError = actionError ?? (navErrorMessage ? new Error(navErrorMessage) : null)
  const confirmMode = uiState.key === routeKey ? uiState.confirmMode : null
  const confirmError = uiState.key === routeKey ? uiState.confirmError : ''

  const articleRef = useRef(null)
  const staleLockRef = useRef(false)
  const navStateRef = useRef(location.state)
  useEffect(() => {
    articleRef.current = article
  }, [article])
  useEffect(() => {
    navStateRef.current = location.state
  }, [location.state])

  const isDirty = useMemo(() => {
    if (isNewMode && !eligibilityVerified) return false
    if (article && !EDITABLE_STATUSES.has(article.status)) return false
    return hasUnsavedArticleChanges(form, article)
  }, [article, eligibilityVerified, form, isNewMode])

  useEffect(() => {
    if (!isDirty && !pendingAction) return undefined
    function handleBeforeUnload(event) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isDirty, pendingAction])

  useEffect(() => {
    const controller = new AbortController()
    const requestId = activeCategoryRequestIdRef.current + 1
    activeCategoryRequestIdRef.current = requestId
    const targetToken = categoryReloadToken

    listArticleCategories(controller.signal)
      .then(data => {
        if (controller.signal.aborted || activeCategoryRequestIdRef.current !== requestId) return
        setCategoryState({ token: targetToken, items: data.items ?? [], error: null })
      })
      .catch(err => {
        if (err.name === 'AbortError' || controller.signal.aborted || activeCategoryRequestIdRef.current !== requestId) return
        setCategoryState(prev => ({ token: targetToken, items: prev.items, error: err }))
      })

    return () => controller.abort()
  }, [categoryReloadToken])

  useEffect(() => {
    if (!isNewMode) return undefined

    const controller = new AbortController()
    const requestId = activeEligibilityRequestIdRef.current + 1
    activeEligibilityRequestIdRef.current = requestId
    const targetToken = eligibilityReloadToken

    listDoctorArticles({ limit: 1, offset: 0, signal: controller.signal })
      .then(() => {
        if (controller.signal.aborted || activeEligibilityRequestIdRef.current !== requestId) return
        setEligibilityState({ token: targetToken, verified: true, error: null })
      })
      .catch(err => {
        if (err.name === 'AbortError' || controller.signal.aborted || activeEligibilityRequestIdRef.current !== requestId) return
        setEligibilityState({ token: targetToken, verified: false, error: err })
        setFormState({ key: `new:${targetToken}`, values: toFormSnapshot(null) })
      })

    return () => controller.abort()
  }, [eligibilityReloadToken, isNewMode])

  useEffect(() => {
    if (isNewMode) return undefined

    const controller = new AbortController()
    const requestId = activeArticleRequestIdRef.current + 1
    activeArticleRequestIdRef.current = requestId
    const targetKey = routeKey

    getDoctorArticle(routeArticleId, controller.signal)
      .then(data => {
        if (controller.signal.aborted || activeArticleRequestIdRef.current !== requestId) return
        const navOutcome = typeof navStateRef.current?.editorOutcome === 'string' ? navStateRef.current.editorOutcome : null
        const navNotice = navOutcome ? (EDITOR_OUTCOME_NOTICES[navOutcome] ?? '') : ''
        const navErr = navOutcome && EDITOR_OUTCOME_ERRORS[navOutcome] ? new Error(EDITOR_OUTCOME_ERRORS[navOutcome]) : null
        setArticleState({ key: targetKey, article: data.article, error: null })
        setFormState({ key: targetKey, values: toFormSnapshot(data.article) })
        setUiState(prev => ({
          key: targetKey,
          fieldErrors: {},
          actionError: prev.key === targetKey ? prev.actionError : navErr,
          notice: prev.key === targetKey ? prev.notice : navNotice,
          confirmMode: null,
          confirmError: '',
        }))
      })
      .catch(err => {
        if (err.name === 'AbortError' || controller.signal.aborted || activeArticleRequestIdRef.current !== requestId) return
        setArticleState({ key: targetKey, article: null, error: err })
        setFormState({ key: targetKey, values: toFormSnapshot(null) })
      })

    return () => controller.abort()
  }, [isNewMode, routeArticleId, routeKey])

  const patchUi = useCallback(updates => {
    setUiState(prev => {
      const base = prev.key === routeKey
        ? prev
        : { key: routeKey, fieldErrors: {}, actionError: null, notice: '', confirmMode: null, confirmError: '' }
      return { ...base, ...updates, key: routeKey }
    })
  }, [routeKey])

  const updateField = useCallback((field, value) => {
    setFormState(prev => {
      const baseValues = prev.key === routeKey ? prev.values : toFormSnapshot(articleRef.current)
      return { key: routeKey, values: { ...baseValues, [field]: value } }
    })
    setUiState(prev => {
      const base = prev.key === routeKey
        ? prev
        : { key: routeKey, fieldErrors: {}, actionError: null, notice: '', confirmMode: null, confirmError: '' }
      const nextErrors = { ...base.fieldErrors }
      delete nextErrors[field]
      return { ...base, fieldErrors: nextErrors, actionError: null, notice: '' }
    })
  }, [routeKey])

  const applyServerError = useCallback((err, { prefixMessage = '', actionType = 'save', targetKey = routeKey } = {}) => {
    if (isAuthOrAccessError(err)) {
      if (isNewMode) {
        setEligibilityState({ token: eligibilityReloadToken, verified: false, error: err })
      } else {
        setArticleState({ key: targetKey, article: null, error: err })
      }
      setFormState({ key: targetKey, values: toFormSnapshot(null) })
      setUiState({ key: targetKey, fieldErrors: {}, actionError: null, notice: '', confirmMode: null, confirmError: '' })
      return
    }

    const mappedDetails = mapValidationDetails(err?.details)
    const formattedMessage = formatMutationFailureMessage(err, actionType)
    const message = prefixMessage ? `${prefixMessage}${formattedMessage}` : formattedMessage
    const nextActionError = Object.assign(new Error(message), { code: err?.code, status: err?.status })

    setUiState(prev => {
      const base = prev.key === targetKey
        ? prev
        : { key: targetKey, fieldErrors: {}, actionError: null, notice: '', confirmMode: null, confirmError: '' }
      return {
        ...base,
        fieldErrors: Object.keys(mappedDetails).length > 0 ? { ...base.fieldErrors, ...mappedDetails } : base.fieldErrors,
        actionError: nextActionError,
      }
    })
  }, [eligibilityReloadToken, isNewMode, routeKey])

  const syncSavedArticle = useCallback((savedArticle, nextNotice = '') => {
    const nextKey = `${savedArticle.id}:${reloadToken}`
    articleRef.current = savedArticle
    setArticleState({ key: nextKey, article: savedArticle, error: null })
    setFormState({ key: nextKey, values: toFormSnapshot(savedArticle) })
    setUiState({
      key: nextKey,
      fieldErrors: {},
      actionError: null,
      notice: nextNotice,
      confirmMode: null,
      confirmError: '',
    })
  }, [reloadToken])

  const syncCoverUpdatedArticle = useCallback((updatedArticle, nextNotice = '') => {
    const nextKey = `${updatedArticle.id}:${reloadToken}`
    articleRef.current = updatedArticle
    setArticleState({ key: nextKey, article: updatedArticle, error: null })
    // Preserve any unsaved text edits while synchronizing authoritative version and coverImageAlt.
    setFormState(prev => {
      const baseValues = prev.key === routeKey ? prev.values : toFormSnapshot(updatedArticle)
      return {
        key: nextKey,
        values: {
          ...baseValues,
          coverImageAlt: updatedArticle.coverImageAlt ?? '',
        },
      }
    })
    setUiState(prev => {
      const base = prev.key === routeKey ? prev.fieldErrors : {}
      const nextErrors = { ...base }
      delete nextErrors.coverImageAlt
      return {
        key: nextKey,
        fieldErrors: nextErrors,
        actionError: null,
        notice: nextNotice,
        confirmMode: null,
        confirmError: '',
      }
    })
    setCoverSelectionResetToken(token => token + 1)
  }, [reloadToken, routeKey])

  const executeCoverUpload = useCallback(async ({ file, coverImageAlt }) => {
    const currentArticle = articleRef.current
    if (mutatingRef.current || staleLockRef.current || loading || !currentArticle) return false

    const opRouteKey = routeKey
    const opId = activeOperationIdRef.current + 1
    activeOperationIdRef.current = opId
    mutatingRef.current = true
    setPendingAction('cover-upload')
    patchUi({ confirmMode: null, confirmError: '', actionError: null, notice: '' })

    try {
      const { article: updated } = await uploadDoctorArticleCover(currentArticle.id, {
        file,
        version: currentArticle.version,
        coverImageAlt,
      })
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) {
        return false
      }
      pendingCoverUploadRef.current = null
      syncCoverUpdatedArticle(
        updated,
        currentArticle.status === 'published'
          ? 'Cover image updated and live.'
          : 'Cover image uploaded.',
      )
      return true
    } catch (err) {
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) {
        return false
      }
      if (isAuthOrAccessError(err)) {
        applyServerError(err, { actionType: 'cover-upload' })
      } else {
        const message = formatCoverErrorMessage(err)
        const nextErr = Object.assign(new Error(message), {
          code: err?.code,
          status: err?.status,
          isUncertainCoverFailure: isUncertainCoverError(err),
        })
        patchUi({ confirmMode: null, confirmError: '', actionError: nextErr })
      }
      return false
    } finally {
      if (activeOperationIdRef.current === opId) {
        mutatingRef.current = false
        if (isMountedRef.current) setPendingAction(null)
      }
    }
  }, [applyServerError, loading, patchUi, routeKey, syncCoverUpdatedArticle])

  const handleRequestUploadCover = useCallback(async ({ file, coverImageAlt }) => {
    const currentArticle = articleRef.current
    if (mutatingRef.current || staleLockRef.current || loading || !currentArticle) return false
    if (currentArticle.status === 'published') {
      pendingCoverUploadRef.current = { file, coverImageAlt }
      patchUi({ confirmError: '', confirmMode: 'cover-upload' })
      return false
    }
    return executeCoverUpload({ file, coverImageAlt })
  }, [executeCoverUpload, loading, patchUi])

  const executeCoverRemove = useCallback(async () => {
    const currentArticle = articleRef.current
    if (mutatingRef.current || staleLockRef.current || loading || !currentArticle) return

    const opRouteKey = routeKey
    const opId = activeOperationIdRef.current + 1
    activeOperationIdRef.current = opId
    mutatingRef.current = true
    setPendingAction('cover-remove')
    patchUi({ confirmError: '', actionError: null, notice: '' })

    try {
      const { article: updated } = await removeDoctorArticleCover(currentArticle.id, currentArticle.version)
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) {
        return
      }
      syncCoverUpdatedArticle(
        updated,
        currentArticle.status === 'published'
          ? 'Cover image removed from published article.'
          : 'Cover image removed.',
      )
    } catch (err) {
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) {
        return
      }
      if (isAuthOrAccessError(err)) {
        applyServerError(err, { actionType: 'cover-remove' })
      } else {
        const message = formatCoverErrorMessage(err)
        const nextErr = Object.assign(new Error(message), {
          code: err?.code,
          status: err?.status,
          isUncertainCoverFailure: isUncertainCoverError(err),
        })
        patchUi({ confirmMode: null, confirmError: '', actionError: nextErr })
      }
    } finally {
      if (activeOperationIdRef.current === opId) {
        mutatingRef.current = false
        if (isMountedRef.current) setPendingAction(null)
      }
    }
  }, [applyServerError, loading, patchUi, routeKey, syncCoverUpdatedArticle])

  const handleSave = useCallback(async () => {
    if (mutatingRef.current || staleLockRef.current || loading || !eligibilityVerified) return
    const currentArticle = articleRef.current
    const isPublished = currentArticle?.status === 'published'

    const validation = isPublished ? validateArticleComplete(form) : validateArticleDraft(form)
    if (!validation.isValid) {
      patchUi({
        fieldErrors: validation.errors,
        actionError: new Error('Please fix the highlighted fields before saving.'),
        notice: '',
      })
      return
    }

    if (currentArticle) {
      const patchPayload = buildPatchArticlePayload(form, currentArticle)
      if (!patchPayload) {
        patchUi({ notice: 'No unsaved changes to save.' })
        return
      }

      const opRouteKey = routeKey
      const opId = activeOperationIdRef.current + 1
      activeOperationIdRef.current = opId
      mutatingRef.current = true
      setPendingAction('save')
      patchUi({ actionError: null, notice: '' })

      try {
        const { article: updated } = await updateDoctorArticle(currentArticle.id, patchPayload)
        if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) return
        syncSavedArticle(updated, isPublished ? 'Published article updated and live.' : 'Draft saved.')
      } catch (err) {
        if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) return
        applyServerError(err, { actionType: 'save' })
      } finally {
        if (activeOperationIdRef.current === opId) {
          mutatingRef.current = false
          if (isMountedRef.current) setPendingAction(null)
        }
      }
      return
    }

    const opRouteKey = routeKey
    const opId = activeOperationIdRef.current + 1
    activeOperationIdRef.current = opId
    mutatingRef.current = true
    setPendingAction('save')
    patchUi({ actionError: null, notice: '' })

    try {
      const { article: created } = await createDoctorArticleDraft(buildCreateDraftPayload(form))
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) return
      navigate(`/doctor/articles/${created.id}`, { replace: true, state: { editorOutcome: 'draft_created' } })
    } catch (err) {
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) return
      applyServerError(err, { actionType: 'create' })
    } finally {
      if (activeOperationIdRef.current === opId) {
        mutatingRef.current = false
        if (isMountedRef.current) setPendingAction(null)
      }
    }
  }, [applyServerError, eligibilityVerified, form, loading, navigate, patchUi, routeKey, syncSavedArticle])

  const handleSubmitForReview = useCallback(async () => {
    if (mutatingRef.current || staleLockRef.current || loading || !eligibilityVerified) return
    const validation = validateArticleComplete(form)
    if (!validation.isValid) {
      patchUi({
        fieldErrors: validation.errors,
        actionError: new Error('Complete all required fields before submitting for review.'),
        notice: '',
      })
      return
    }

    const opRouteKey = routeKey
    const opId = activeOperationIdRef.current + 1
    activeOperationIdRef.current = opId
    mutatingRef.current = true
    setPendingAction('submit')
    patchUi({ actionError: null, notice: '' })

    const isStale = () => !isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId
    let savedArticle = articleRef.current
    const wasNewCreation = !savedArticle

    try {
      try {
        if (wasNewCreation) {
          const { article: created } = await createDoctorArticleDraft(buildCreateDraftPayload(form))
          if (isStale()) return
          savedArticle = created
        } else {
          const patchPayload = buildPatchArticlePayload(form, savedArticle)
          if (patchPayload) {
            const { article: updated } = await updateDoctorArticle(savedArticle.id, patchPayload)
            if (isStale()) return
            savedArticle = updated
            syncSavedArticle(updated, '')
          }
        }
      } catch (saveErr) {
        if (!isStale()) {
          applyServerError(saveErr, { actionType: wasNewCreation ? 'create' : 'save' })
        }
        return
      }

      try {
        const { article: submitted } = await submitDoctorArticle(savedArticle.id, savedArticle.version)
        if (isStale()) return
        if (wasNewCreation) {
          navigate(`/doctor/articles/${submitted.id}`, {
            replace: true,
            state: { editorOutcome: 'submitted' },
          })
        } else {
          syncSavedArticle(submitted, 'Article submitted for admin review.')
        }
      } catch (submitErr) {
        if (isStale()) return
        if (wasNewCreation) {
          navigate(`/doctor/articles/${savedArticle.id}`, {
            replace: true,
            state: { editorOutcome: 'draft_saved_submit_failed' },
          })
        } else {
          applyServerError(submitErr, {
            prefixMessage: 'Your draft was saved, but submission failed: ',
            actionType: 'submit',
            targetKey: `${savedArticle.id}:${reloadToken}`,
          })
        }
      }
    } finally {
      if (activeOperationIdRef.current === opId) {
        mutatingRef.current = false
        if (isMountedRef.current) setPendingAction(null)
      }
    }
  }, [applyServerError, eligibilityVerified, form, loading, navigate, patchUi, reloadToken, routeKey, syncSavedArticle])

  const handleConfirmWithdraw = useCallback(async () => {
    const currentArticle = articleRef.current
    if (mutatingRef.current || staleLockRef.current || !currentArticle) return

    const opRouteKey = routeKey
    const opId = activeOperationIdRef.current + 1
    activeOperationIdRef.current = opId
    mutatingRef.current = true
    setPendingAction('withdraw')
    patchUi({ confirmError: '', actionError: null, notice: '' })

    try {
      const { article: updated } = await withdrawDoctorArticle(currentArticle.id, currentArticle.version)
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) return
      syncSavedArticle(
        updated,
        updated.status === 'archived'
          ? 'Article withdrawn and archived.'
          : 'Article withdrawn to draft for editing.',
      )
    } catch (err) {
      if (!isMountedRef.current || activeRouteKeyRef.current !== opRouteKey || activeOperationIdRef.current !== opId) return
      if (isAuthOrAccessError(err)) {
        applyServerError(err, { actionType: 'withdraw' })
      } else if (err?.code === 'ARTICLE_CONFLICT') {
        patchUi({ confirmMode: null, confirmError: '' })
        applyServerError(err, { actionType: 'withdraw' })
      } else {
        const message = formatMutationFailureMessage(err, 'withdraw')
        patchUi({
          confirmError: message,
          actionError: Object.assign(new Error(message), { code: err?.code, status: err?.status }),
        })
      }
    } finally {
      if (activeOperationIdRef.current === opId) {
        mutatingRef.current = false
        if (isMountedRef.current) setPendingAction(null)
      }
    }
  }, [applyServerError, patchUi, routeKey, syncSavedArticle])

  const handleBackClick = useCallback(event => {
    if (mutatingRef.current) {
      event.preventDefault()
      return
    }
    if (!isDirty) return
    event.preventDefault()
    patchUi({ confirmError: '', confirmMode: 'leave' })
  }, [isDirty, patchUi])

  const handleReloadLatest = useCallback(() => {
    if (isNewMode) {
      setEligibilityReloadToken(token => token + 1)
    } else {
      setReloadToken(token => token + 1)
    }
  }, [isNewMode])

  const status = article?.status ?? 'draft'
  const isEditable = isNewMode ? eligibilityVerified : (!article || EDITABLE_STATUSES.has(status))
  const isPendingReview = status === 'pending_review'
  const isPublished = status === 'published'
  const isRejected = status === 'rejected'
  const isArchived = status === 'archived'
  const isConflict = effectiveActionError?.code === 'ARTICLE_CONFLICT'
  const isUncertainOutcome = (
    effectiveActionError?.code === 'COVER_UPLOAD_OUTCOME_UNCERTAIN'
    || effectiveActionError?.code === 'COVER_REMOVAL_OUTCOME_UNCERTAIN'
    || Boolean(effectiveActionError?.isUncertainCoverFailure)
  )
  const isStaleOrUncertain = isConflict || isUncertainOutcome
  useEffect(() => {
    staleLockRef.current = isStaleOrUncertain
  }, [isStaleOrUncertain])

  const titleCount = unicodeLength(form.title.trim())
  const summaryCount = unicodeLength(form.summary.trim())
  const rawBodyCount = unicodeLength(form.bodyMarkdown)
  const trimmedBodyCount = unicodeLength(form.bodyMarkdown.trim())

  const isDoctorNotApproved = loadError?.code === 'DOCTOR_NOT_APPROVED'
  const isAccountDisabled = loadError?.code === 'ACCOUNT_DISABLED'
  const isAuthError = loadError?.status === 401 || loadError?.code === 'AUTHENTICATION_REQUIRED'
  const isNotFound = loadError?.status === 404 || loadError?.code === 'ARTICLE_NOT_FOUND'

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f6f1] text-slate-900">
      <PublicHeader editorial forceEnglish />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#d9d1c5] pb-5">
          <div className="min-w-0">
            <Link
              aria-disabled={Boolean(pendingAction)}
              className={`inline-flex items-center gap-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${pendingAction ? 'pointer-events-none text-slate-400' : 'text-[#2c7a68] hover:text-[#0f2747]'}`}
              onClick={handleBackClick}
              to="/doctor/articles"
            >
              &larr; Back to My Health Articles
            </Link>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <h1 className="break-words text-2xl font-semibold tracking-tight text-[#0f2747] sm:text-3xl">
                {isNewMode ? 'New Health Article' : (article?.title?.trim() || 'Untitled draft')}
              </h1>
              {article && (
                <ArticleStatusBadge
                  lastEditedAfterPublishAt={article.lastEditedAfterPublishAt}
                  status={article.status}
                />
              )}
              {article && (
                <span className="text-xs font-medium text-slate-500">Version {article.version}</span>
              )}
            </div>
          </div>
        </div>

        {loading && (
          <div className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600" role="status">
            {isNewMode ? 'Verifying article permissions…' : 'Loading article…'}
          </div>
        )}

        {!loading && loadError && (
          <section
            className={`mt-6 rounded-2xl border p-6 ${isDoctorNotApproved ? 'border-amber-200 bg-amber-50 text-amber-950' : 'border-rose-200 bg-rose-50 text-rose-950'}`}
            role="alert"
          >
            <h2 className="text-lg font-semibold">
              {isDoctorNotApproved
                ? 'Verification approval required'
                : isAccountDisabled
                  ? 'Account disabled'
                  : isAuthError
                    ? 'Sign in required'
                    : isNotFound
                      ? 'Article not found'
                      : 'Could not load article'}
            </h2>
            <p className="mt-2 text-sm leading-6">{loadError.message || 'Unable to load this article.'}</p>
            <div className="mt-4 flex flex-wrap gap-3">
              {isDoctorNotApproved && (
                <Link
                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960]"
                  to="/doctor/verification"
                >
                  Go to verification
                </Link>
              )}
              {isAuthError && (
                <Link
                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960]"
                  to="/login"
                >
                  Go to login
                </Link>
              )}
              {!isDoctorNotApproved && !isAccountDisabled && !isAuthError && !isNotFound && (
                <button
                  className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960]"
                  onClick={handleReloadLatest}
                  type="button"
                >
                  Try again
                </button>
              )}
              <Link
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                to="/doctor/articles"
              >
                Back to My Health Articles
              </Link>
            </div>
          </section>
        )}

        {!loading && !loadError && (
          <div className="mt-6 space-y-6">
            {isRejected && article?.rejectionReason && (
              <section className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-rose-950" role="alert">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-rose-800">Rejection feedback</h2>
                <p className="mt-1.5 break-words text-sm leading-6 text-rose-900">{article.rejectionReason}</p>
              </section>
            )}

            {isPendingReview && (
              <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950" role="status">
                <h2 className="text-sm font-semibold">Editing locked during review</h2>
                <p className="mt-1 text-sm leading-6 text-amber-900">
                  This article is currently under admin review. Withdraw it back to draft if you need to make changes.
                </p>
              </section>
            )}

            {isPublished && (
              <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950" role="note">
                <h2 className="text-sm font-semibold">Live published article</h2>
                <p className="mt-1 text-sm leading-6 text-amber-900">
                  Saved changes become publicly visible immediately without another approval, and the article is flagged for post-publish review.
                </p>
              </section>
            )}

            {isArchived && (
              <section className="rounded-2xl border border-slate-300 bg-slate-100 p-5 text-slate-900" role="status">
                <h2 className="text-sm font-semibold">Archived article (read-only)</h2>
                <p className="mt-1 text-sm leading-6 text-slate-700">
                  This article was archived{article?.archivedAt ? ` on ${formatDateTime(article.archivedAt)}` : ''} and is no longer publicly listed.
                </p>
                {article?.archiveReason && (
                  <p className="mt-2 break-words text-sm text-slate-800">
                    <span className="font-semibold">Archive reason: </span>
                    {article.archiveReason}
                  </p>
                )}
              </section>
            )}

            {categoriesError && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900" role="alert">
                <span>Could not load article categories: {categoriesError.message}</span>
                <button
                  className="rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100"
                  onClick={() => setCategoryReloadToken(t => t + 1)}
                  type="button"
                >
                  Retry categories
                </button>
              </div>
            )}

            {notice && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900" role="status">
                {notice}
              </div>
            )}

            {effectiveActionError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-950" role="alert">
                <p className="font-medium">{effectiveActionError.message}</p>
                {isStaleOrUncertain && (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {isDirty && (
                      <span className="text-xs text-rose-800">
                        Warning: reloading will discard your unsaved local edits.
                      </span>
                    )}
                    <button
                      className="inline-flex min-h-9 items-center justify-center rounded-lg bg-[#0f2747] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#173960]"
                      onClick={handleReloadLatest}
                      type="button"
                    >
                      Reload latest version
                    </button>
                  </div>
                )}
              </div>
            )}

            {isEditable ? (
              <form className="space-y-6" onSubmit={event => event.preventDefault()}>
                <section className="rounded-2xl border border-[#d9d1c5] bg-white p-5 shadow-xs sm:p-6">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div>
                      <label className="block text-sm font-semibold text-slate-800" htmlFor="article-category">
                        Category
                      </label>
                      <select
                        aria-describedby={fieldErrors.categoryId ? 'article-category-error' : undefined}
                        aria-invalid={Boolean(fieldErrors.categoryId)}
                        className="mt-2 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20 disabled:bg-slate-100"
                        disabled={Boolean(pendingAction) || categoriesLoading}
                        id="article-category"
                        onChange={event => updateField('categoryId', event.target.value)}
                        value={form.categoryId}
                      >
                        <option value="">
                          {categoriesLoading ? 'Loading categories…' : 'Select a category'}
                        </option>
                        {categories.map(category => (
                          <option key={category.id} value={String(category.id)}>
                            {category.nameEn} ({category.nameHi})
                          </option>
                        ))}
                      </select>
                      {fieldErrors.categoryId && (
                        <p className="mt-1.5 text-xs font-medium text-rose-700" id="article-category-error" role="alert">
                          {fieldErrors.categoryId}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-semibold text-slate-800" htmlFor="article-language">
                        Language
                      </label>
                      <select
                        aria-describedby={fieldErrors.language ? 'article-language-error' : undefined}
                        aria-invalid={Boolean(fieldErrors.language)}
                        className="mt-2 min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20"
                        disabled={Boolean(pendingAction)}
                        id="article-language"
                        onChange={event => updateField('language', event.target.value)}
                        value={form.language}
                      >
                        <option value="en">English (en)</option>
                        <option value="hi">Hindi (hi)</option>
                      </select>
                      {fieldErrors.language && (
                        <p className="mt-1.5 text-xs font-medium text-rose-700" id="article-language-error" role="alert">
                          {fieldErrors.language}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <label className="block text-sm font-semibold text-slate-800" htmlFor="article-title">
                        Title
                      </label>
                      <span className="text-xs text-slate-500">{titleCount} / 180 (min 5 to submit)</span>
                    </div>
                    <input
                      aria-describedby={fieldErrors.title ? 'article-title-error' : undefined}
                      aria-invalid={Boolean(fieldErrors.title)}
                      className="mt-2 min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20"
                      disabled={Boolean(pendingAction)}
                      id="article-title"
                      onChange={event => updateField('title', event.target.value)}
                      placeholder="Clear, patient-friendly headline"
                      type="text"
                      value={form.title}
                    />
                    {fieldErrors.title && (
                      <p className="mt-1.5 text-xs font-medium text-rose-700" id="article-title-error" role="alert">
                        {fieldErrors.title}
                      </p>
                    )}
                  </div>

                  <div className="mt-5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <label className="block text-sm font-semibold text-slate-800" htmlFor="article-summary">
                        Summary (optional)
                      </label>
                      <span className="text-xs text-slate-500">{summaryCount} / 400</span>
                    </div>
                    <textarea
                      aria-describedby={fieldErrors.summary ? 'article-summary-error' : undefined}
                      aria-invalid={Boolean(fieldErrors.summary)}
                      className="mt-2 min-h-20 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20"
                      disabled={Boolean(pendingAction)}
                      id="article-summary"
                      onChange={event => updateField('summary', event.target.value)}
                      placeholder="Brief overview shown in article listings"
                      value={form.summary}
                    />
                    {fieldErrors.summary && (
                      <p className="mt-1.5 text-xs font-medium text-rose-700" id="article-summary-error" role="alert">
                        {fieldErrors.summary}
                      </p>
                    )}
                  </div>
                </section>

                <DoctorArticleCoverSection
                  article={article}
                  coverImageAlt={form.coverImageAlt}
                  coverImageAltError={fieldErrors.coverImageAlt}
                  isEditable
                  isNewMode={isNewMode}
                  isPublished={isPublished}
                  key={`${article?.id ?? 'new'}:${coverSelectionResetToken}`}
                  onCoverImageAltChange={value => updateField('coverImageAlt', value)}
                  onRequestRemoveCover={() => patchUi({ confirmError: '', confirmMode: 'cover-remove' })}
                  onUploadCover={handleRequestUploadCover}
                  pendingAction={pendingAction}
                  staleLock={isStaleOrUncertain}
                />

                <section className="overflow-hidden rounded-2xl border border-[#d9d1c5] bg-white p-5 shadow-xs sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-base font-semibold text-[#0f2747]">Article Body (Markdown)</h2>
                      <p className="mt-0.5 break-words text-xs text-slate-500">
                        Formatting: <code># Heading</code>, <code>**bold**</code>, <code>*italic*</code>, <code>- list</code>, <code>&gt; quote</code>, <code>[label](https://...)</code>
                      </p>
                    </div>
                    <div aria-label="Editor view" className="flex items-center gap-2 lg:hidden" role="tablist">
                      <button
                        aria-controls="article-write-panel"
                        aria-selected={mobilePane === 'write'}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${mobilePane === 'write' ? 'bg-[#0f2747] text-white' : 'border border-slate-300 text-slate-700'}`}
                        onClick={() => setMobilePane('write')}
                        role="tab"
                        type="button"
                      >
                        Write
                      </button>
                      <button
                        aria-controls="article-preview-panel"
                        aria-selected={mobilePane === 'preview'}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${mobilePane === 'preview' ? 'bg-[#0f2747] text-white' : 'border border-slate-300 text-slate-700'}`}
                        onClick={() => setMobilePane('preview')}
                        role="tab"
                        type="button"
                      >
                        Preview
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-6 lg:grid-cols-2">
                    <div className={`min-w-0 ${mobilePane === 'write' ? 'block' : 'hidden lg:block'}`} id="article-write-panel">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <label className="text-sm font-semibold text-slate-800" htmlFor="article-body">
                          Markdown source
                        </label>
                        <span className="text-xs text-slate-500">
                          {rawBodyCount} / 50,000 ({trimmedBodyCount} / 50 min trimmed)
                        </span>
                      </div>
                      <textarea
                        aria-describedby={fieldErrors.bodyMarkdown ? 'article-body-error' : undefined}
                        aria-invalid={Boolean(fieldErrors.bodyMarkdown)}
                        className="mt-2 min-h-80 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-sm leading-6 text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20"
                        disabled={Boolean(pendingAction)}
                        id="article-body"
                        onChange={event => updateField('bodyMarkdown', event.target.value)}
                        placeholder="Write educational guidance using Markdown..."
                        value={form.bodyMarkdown}
                      />
                      {fieldErrors.bodyMarkdown && (
                        <p className="mt-1.5 text-xs font-medium text-rose-700" id="article-body-error" role="alert">
                          {fieldErrors.bodyMarkdown}
                        </p>
                      )}
                    </div>

                    <div className={`min-w-0 ${mobilePane === 'preview' ? 'block' : 'hidden lg:block'}`} id="article-preview-panel">
                      <p className="text-sm font-semibold text-slate-800">Safe live preview</p>
                      <div className="mt-2 min-h-80 overflow-x-auto rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/45 p-4" data-testid="article-preview">
                        {form.bodyMarkdown.trim() ? (
                          <ArticleMarkdownRenderer markdown={form.bodyMarkdown} />
                        ) : (
                          <p className="text-sm text-slate-500">Preview will appear here as you write.</p>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d9d1c5] bg-white p-5 shadow-xs">
                  <div className="flex flex-wrap gap-3">
                    <button
                      className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#0f2747]/30 bg-white px-5 py-2.5 text-sm font-semibold text-[#0f2747] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-wait disabled:opacity-60"
                      disabled={Boolean(pendingAction) || isStaleOrUncertain}
                      onClick={handleSave}
                      type="button"
                    >
                      {pendingAction === 'save'
                        ? 'Saving…'
                        : isPublished
                          ? 'Save published changes'
                          : isRejected
                            ? 'Save changes'
                            : 'Save draft'}
                    </button>

                    {(status === 'draft' || isRejected) && (
                      <button
                        className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#2c7a68] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#236354] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-wait disabled:opacity-60"
                        disabled={Boolean(pendingAction) || isStaleOrUncertain}
                        onClick={handleSubmitForReview}
                        type="button"
                      >
                        {pendingAction === 'submit'
                          ? 'Submitting…'
                          : isRejected
                            ? 'Resubmit for review'
                            : 'Submit for review'}
                      </button>
                    )}
                  </div>

                  {isPublished && (
                    <button
                      className="inline-flex min-h-11 items-center justify-center rounded-lg border border-rose-300 bg-rose-50 px-5 py-2.5 text-sm font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-wait disabled:opacity-60"
                      disabled={Boolean(pendingAction) || isStaleOrUncertain}
                      onClick={() => patchUi({ confirmError: '', confirmMode: 'withdraw' })}
                      type="button"
                    >
                      Withdraw &amp; archive
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <article className="space-y-6 rounded-2xl border border-[#d9d1c5] bg-white p-6 shadow-xs">
                <div className="flex flex-wrap gap-3 text-xs font-medium text-slate-600">
                  <span>Category: {article?.category ? `${article.category.nameEn} (${article.category.nameHi})` : 'Uncategorized'}</span>
                  <span>&middot;</span>
                  <span>Language: {article?.language === 'hi' ? 'Hindi (hi)' : 'English (en)'}</span>
                  {article?.submittedAt && (
                    <>
                      <span>&middot;</span>
                      <span>Submitted: {formatDateTime(article.submittedAt)}</span>
                    </>
                  )}
                </div>

                {article?.summary && (
                  <p className="rounded-xl bg-[#f8f6f1] p-4 text-sm leading-6 text-slate-700">
                    {article.summary}
                  </p>
                )}

                <DoctorArticleCoverSection
                  article={article}
                  coverImageAlt={article?.coverImageAlt ?? ''}
                  isEditable={false}
                  isNewMode={false}
                  isPublished={false}
                  onCoverImageAltChange={() => {}}
                  onRequestRemoveCover={() => {}}
                  onUploadCover={async () => false}
                  pendingAction={pendingAction}
                />

                <div className="border-t border-slate-200 pt-5" data-testid="article-readonly-body">
                  <ArticleMarkdownRenderer markdown={article?.bodyMarkdown ?? ''} />
                </div>

                {isPendingReview && (
                  <div className="border-t border-slate-200 pt-5">
                    <button
                      className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#0f2747]/30 bg-white px-5 py-2.5 text-sm font-semibold text-[#0f2747] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-wait disabled:opacity-60"
                      disabled={Boolean(pendingAction) || isStaleOrUncertain}
                      onClick={() => patchUi({ confirmError: '', confirmMode: 'withdraw' })}
                      type="button"
                    >
                      Withdraw to draft
                    </button>
                  </div>
                )}
              </article>
            )}
          </div>
        )}
      </main>

      <ArticleConfirmDialog
        cancelLabel="Cancel"
        confirmLabel={isPublished ? 'Withdraw and archive' : 'Withdraw to draft'}
        confirmTone={isPublished ? 'danger' : 'primary'}
        description={
          isPublished
            ? `Withdrawing a published article permanently archives it and removes it from all public Health Hub listings. This action cannot be undone.${isDirty ? ' You also have unsaved local edits that will be lost.' : ''}`
            : 'Withdrawing this article returns it to draft status so you can edit and resubmit it later.'
        }
        error={confirmError}
        eyebrow={isPublished ? 'Permanent archive' : 'Withdraw submission'}
        onClose={() => patchUi({ confirmMode: null })}
        onConfirm={handleConfirmWithdraw}
        open={confirmMode === 'withdraw'}
        pending={pendingAction === 'withdraw'}
        title={isPublished ? 'Archive this published article?' : 'Withdraw from review?'}
      />

      <ArticleConfirmDialog
        cancelLabel="Keep editing"
        confirmLabel="Leave without saving"
        confirmTone="danger"
        description="You have unsaved changes in this article. If you leave now, those edits will be lost."
        eyebrow="Unsaved changes"
        onClose={() => patchUi({ confirmMode: null })}
        onConfirm={() => {
          patchUi({ confirmMode: null })
          navigate('/doctor/articles')
        }}
        open={confirmMode === 'leave'}
        title="Discard unsaved changes?"
      />

      <ArticleConfirmDialog
        cancelLabel="Cancel"
        confirmLabel={article?.hasCoverImage ? 'Replace live cover' : 'Publish cover image'}
        confirmTone="primary"
        description="This article is currently published. Updating its cover image becomes publicly visible immediately and creates a new published revision."
        eyebrow="Live article cover"
        onClose={() => {
          pendingCoverUploadRef.current = null
          patchUi({ confirmMode: null })
        }}
        onConfirm={() => {
          const pending = pendingCoverUploadRef.current
          if (pending) {
            executeCoverUpload(pending)
          }
        }}
        open={confirmMode === 'cover-upload'}
        pending={pendingAction === 'cover-upload'}
        title="Update live cover image?"
      />

      <ArticleConfirmDialog
        cancelLabel="Cancel"
        confirmLabel="Remove cover"
        confirmTone="danger"
        description={
          isPublished
            ? 'Removing the cover image from a published article becomes publicly visible immediately and clears its alternative text.'
            : 'Removing this cover image clears the image and its alternative text from this article.'
        }
        eyebrow={isPublished ? 'Live article cover' : 'Remove cover image'}
        onClose={() => patchUi({ confirmMode: null })}
        onConfirm={executeCoverRemove}
        open={confirmMode === 'cover-remove'}
        pending={pendingAction === 'cover-remove'}
        title="Remove cover image?"
      />

      <PublicFooter />
    </div>
  )
}

export function DoctorArticleEditorPage() {
  const { id: routeArticleId } = useParams()
  const location = useLocation()
  const sessionKey = `${routeArticleId ?? 'new'}:${location.key}`
  return <DoctorArticleEditorSession key={sessionKey} />
}
