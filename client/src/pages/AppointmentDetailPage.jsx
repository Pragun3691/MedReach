import { useModalDialog } from '../hooks/useModalDialog.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AppointmentDocumentsPanel } from '../components/AppointmentDocumentsPanel.jsx'
import { CancellationDialog } from '../components/CancellationDialog.jsx'
import { DeviceCheck } from '../components/DeviceCheck.jsx'
import { DeviceCheckDialog } from '../components/DeviceCheckDialog.jsx'
import { JaasMeeting } from '../components/JaasMeeting.jsx'
import { ClinicalWorkspace } from '../components/ClinicalWorkspace.jsx'
import { PatientConsultationRecord } from '../components/PatientConsultationRecord.jsx'
import { PaymentSummary } from '../components/PaymentSummary.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { appointmentStatusLabels, getAppointmentDisplayStatus } from '../lib/appointment-display.js'
import { formatAppointmentTime, formatFee } from '../lib/appointment-format.js'
import { beginAppointmentConsultation, cancelAppointment, finishAppointmentConsultation, getAppointment, getAppointmentConsultation, getAppointmentVideoSession, markAppointmentNoShow, markAppointmentReady, openAppointmentRoom, saveAppointmentConsultation } from '../lib/api.js'
import { resolveDoctorPortrait } from '../lib/doctor-portraits.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { specializationDisplayName, translateMessage } from '../i18n/messages.js'

const stateTime = (value, locale = 'en-IN') => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(value))

function primaryDate(value, locale = 'en-IN') {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' }).format(new Date(value))
}

function DisplayStatus({ appointment, t }) {
  const status = getAppointmentDisplayStatus(appointment)
  return <span className="patient-appointment-status" data-status={status}>{t ? t(`status.${status}`) : appointmentStatusLabels[status] ?? status}</span>
}

function ConfirmDialog({ heading, message, confirmLabel, pending, onCancel, onConfirm }) {
  const { t } = useLanguage()
  const dialogRef = useRef(null), cancelRef = useRef(null)
  const close = useCallback(() => { if (!pending) onCancel() }, [pending, onCancel])
  useModalDialog({ open: true, onClose: close, dialogRef, initialFocusRef: cancelRef })
  return <div className="consultation-dialog-backdrop" role="presentation"><section ref={dialogRef} tabIndex={-1} aria-labelledby="confirm-heading" aria-modal="true" className="consultation-dialog consultation-dialog--confirm" role="dialog">
    <p className="consultation-dialog__eyebrow">{t('dialog.confirmAction')}</p><h2 id="confirm-heading">{heading}</h2><p className="consultation-dialog__intro">{message}</p>
    <div className="consultation-dialog__actions"><button className="consultation-secondary-button" ref={cancelRef} disabled={pending} onClick={onCancel} type="button">{t('dialog.cancel')}</button><button className="consultation-primary-button" disabled={pending} onClick={onConfirm} type="button">{pending ? t('dialog.wait') : confirmLabel}</button></div>
  </section></div>
}

function PreCallDialog({ appointment, pending, error, forceEnglish, onClose, onJoin, t }) {
  const dialogRef = useRef(null), closeRef = useRef(null)
  const close = useCallback(() => { if (!pending) onClose() }, [pending, onClose])
  useModalDialog({ open: true, onClose: close, dialogRef, initialFocusRef: closeRef })
  return <div className="consultation-dialog-backdrop" role="presentation"><section ref={dialogRef} tabIndex={-1} aria-labelledby="precall-heading" aria-modal="true" className="consultation-dialog consultation-dialog--precall" role="dialog">
    <p className="consultation-dialog__eyebrow">{t('consultation.remote')}</p><h2 id="precall-heading">{t('consultation.withDoctor', { name: appointment.doctor.fullName })}</h2>
    <p className="consultation-dialog__intro">{t('consultation.preCallCopy')}</p><DeviceCheck forceEnglish={forceEnglish} />
    {error && <p className="consultation-action-error" role="alert">{error}</p>}
    <div className="consultation-dialog__actions"><button className="consultation-secondary-button" ref={closeRef} disabled={pending} onClick={onClose} type="button">{t('consultation.back')}</button><button className="consultation-primary-button" disabled={pending} onClick={onJoin} type="button">{pending ? t('consultation.authorizing') : t('consultation.join')}</button></div>
  </section></div>
}

function VideoRoom({ appointment, renderClinicalWorkspace, isDoctor, session, localJoined, participantConnected, error, onBegin, onClose, onConferenceLeft, onLocalJoined, onParticipantJoined, onParticipantLeft, onVideoError, t }) {
  const [section, setSection] = useState('notes')
  const inProgress = Boolean(appointment.consultationFlow.consultationStartedAt && !appointment.consultationFlow.consultationFinishedAt)
  const showSidebar = !isDoctor || inProgress
  const showDocuments = !isDoctor || section === 'documents'
  return <div aria-labelledby="room-heading" aria-modal="true" className="consultation-room-shell" role="dialog">
    <header className="consultation-room-header"><div><p>{isDoctor ? 'MedReach consultation' : t('consultation.medreach')}</p><h2 id="room-heading">{isDoctor ? appointment.patient.fullName : appointment.doctor.fullName}</h2></div><button onClick={onClose} type="button">{isDoctor ? 'Leave room' : t('consultation.leave')}</button></header>
    <div>
      <div aria-live="polite" className="consultation-room-status"><strong>{localJoined ? (isDoctor ? 'Connected to consultation room' : t('consultation.connected')) : (isDoctor ? 'Connecting to consultation room…' : t('consultation.connecting'))}</strong><span>{participantConnected ? (isDoctor ? 'Patient connected' : t('consultation.doctorConnected')) : (isDoctor ? 'Waiting for patient to connect' : t('consultation.waitingDoctor'))}</span></div>
      {error && <p className="consultation-room-error" role="alert">{error}</p>}
    </div>
    <div className={showSidebar ? 'active-consultation-layout' : 'active-consultation-layout active-consultation-layout--video-only'}>
      <JaasMeeting className="consultation-room-frame" onConferenceLeft={onConferenceLeft} onError={onVideoError} onLocalJoined={onLocalJoined} onParticipantJoined={onParticipantJoined} onParticipantLeft={onParticipantLeft} session={session} />
      {showSidebar && <aside aria-label={isDoctor ? 'Consultation workspace' : t('docShare.patientTitle')} className="consultation-room-tools">
        {isDoctor && <div aria-label="Workspace sections" className="consultation-room-tools__sections" role="group">
          {[['notes', 'Notes'], ['prescriptions', 'Prescriptions'], ['documents', 'Documents']].map(([value, label]) => (
            <button aria-pressed={section === value} className="consultation-secondary-button" key={value} onClick={() => setSection(value)} type="button">{label}</button>
          ))}
        </div>}
        {isDoctor && <div className="consultation-room-tools__clinical" hidden={showDocuments}>
          {renderClinicalWorkspace(section)}
        </div>}
        {showDocuments && <AppointmentDocumentsPanel appointment={appointment} inConsultation isDoctor={isDoctor} />}
      </aside>}
    </div>
    {isDoctor && <footer className="consultation-room-footer"><div><strong>{inProgress ? 'Consultation in progress' : 'Clinical consultation not started'}</strong><span>{inProgress ? 'Leaving the video room will not finish this consultation.' : 'Entering the room does not begin the MedReach Consultation.'}</span></div>{!inProgress && appointment.consultationFlow.canBeginConsultation && <button className="consultation-primary-button" onClick={onBegin} type="button">Begin consultation →</button>}</footer>}
  </div>
}

export function AppointmentDetailPage() {
  const languageState = useLanguage()
  const { appointmentId } = useParams()
  const { currentUser } = useAuth()
  const [version, setVersion] = useState(0)
  const [state, setState] = useState({ key: null, appointment: null, error: null })
  const [cancellationOpen, setCancellationOpen] = useState(false)
  const [deviceCheckOpen, setDeviceCheckOpen] = useState(false)
  const [preCallOpen, setPreCallOpen] = useState(false)
  const [videoSession, setVideoSession] = useState(null)
  const [videoError, setVideoError] = useState('')
  const [action, setAction] = useState({ pending: '', error: '' })
  const [confirmation, setConfirmation] = useState(null)
  const [localJoined, setLocalJoined] = useState(false)
  const [participantConnected, setParticipantConnected] = useState(false)
  const [clinicalVersion, setClinicalVersion] = useState(0)
  const [clinicalRevision, setClinicalRevision] = useState(0)
  const [clinicalState, setClinicalState] = useState({ key: null, consultation: null, error: '' })
  const [clinicalPending, setClinicalPending] = useState('')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const connectedParticipantId = useRef(null)
  const videoJoinPending = useRef(false)
  const refresh = useCallback(() => setVersion(value => value + 1), [])
  const appointmentScope = `${currentUser.role}:${currentUser.id}:${appointmentId}`
  const requestKey = `${appointmentScope}:${version}`
  const isDoctor = currentUser.role === 'doctor'
  const t = isDoctor ? (key, values) => translateMessage('en', key, values) : languageState.t
  const locale = isDoctor ? 'en-IN' : languageState.locale

  useEffect(() => {
    const controller = new AbortController()
    const key = requestKey
    getAppointment(appointmentId, controller.signal).then(({ appointment }) => {
      if (!controller.signal.aborted) { setNowMs(Date.now()); setState({ key, appointment, error: null }) }
    }).catch(error => {
      if (!controller.signal.aborted && error.name !== 'AbortError') setState({ key, appointment: null, error })
    })
    return () => controller.abort()
  }, [appointmentId, requestKey])

  const appointment = state.key?.startsWith(`${appointmentScope}:`) ? state.appointment : null
  const loading = !appointment && state.key !== requestKey
  const shouldPollAppointment = !isDoctor && appointment?.status === 'booked' && (
    Boolean(appointment.consultationFlow.readyAt)
    || Boolean(appointment.consultationFlow.roomOpenedAt)
    || Boolean(appointment.consultationFlow.consultationStartedAt)
    || nowMs >= new Date(appointment.consultationFlow.doctorRoomOpensAt).getTime()
  )

  useEffect(() => {
    if (!shouldPollAppointment) return undefined
    const interval = window.setInterval(refresh, 10_000)
    return () => window.clearInterval(interval)
  }, [refresh, shouldPollAppointment])

  useEffect(() => {
    if (!appointment || appointment.status !== 'booked') return undefined
    const now = Date.now()
    const next = [appointment.consultationFlow.checkInOpensAt, appointment.consultationFlow.doctorRoomOpensAt, appointment.consultationFlow.noShowAvailableAt, appointment.consultationFlow.startCutoffAt].map(value => new Date(value).getTime()).filter(value => value > now).sort((a, b) => a - b)[0]
    if (!next) return undefined
    const timeout = window.setTimeout(refresh, Math.min(next - now + 100, 2_147_483_647))
    return () => window.clearTimeout(timeout)
  }, [appointment, refresh])

  const consultationId = appointment?.consultationFlow.consultationId
  const shouldLoadClinical = Boolean(consultationId) && (isDoctor || (
    appointment.status === 'completed' && appointment.consultationFlow.consultationFinishedAt
  ))
  const clinicalKey = `${appointmentScope}:${consultationId ?? 'none'}:${clinicalVersion}`
  useEffect(() => {
    if (!shouldLoadClinical) return undefined
    const controller = new AbortController()
    const key = clinicalKey
    getAppointmentConsultation(appointment.id, controller.signal)
      .then(({ consultation }) => {
        if (!controller.signal.aborted) setClinicalState({ key, consultation, error: '' })
      })
      .catch(error => {
        if (!controller.signal.aborted && error.name !== 'AbortError') setClinicalState({ key, consultation: null, error: error.message })
      })
    return () => controller.abort()
  }, [appointment, clinicalKey, shouldLoadClinical])

  async function runAction(name, request) {
    if (action.pending) return false
    setAction({ pending: name, error: '' })
    try {
      await request(); refresh(); return true
    } catch (error) {
      setAction({ pending: '', error: error.message })
      if (error.status === 409) refresh()
      return false
    } finally {
      setAction(current => current.pending === name ? { ...current, pending: '' } : current)
    }
  }

  async function confirmCancellation(reason) {
    await cancelAppointment(appointment.id, reason); setCancellationOpen(false); refresh(); window.dispatchEvent(new Event('medreach:notifications-changed'))
  }

  async function enterRoom() {
    if (action.pending || videoSession?.scope === appointmentScope || videoJoinPending.current) return
    videoJoinPending.current = true
    setAction({ pending: 'video', error: '' })
    try {
      const session = await getAppointmentVideoSession(appointment.id)
      setVideoSession({ scope: appointmentScope, session }); setPreCallOpen(false); setVideoError(''); setLocalJoined(false); setParticipantConnected(false); connectedParticipantId.current = null
    } catch (error) {
      setAction({ pending: '', error: error.code === 'VIDEO_CONFIGURATION_UNAVAILABLE' ? t('consultation.videoUnavailable') : error.message })
      if (error.status === 409) refresh()
    } finally {
      videoJoinPending.current = false
      setAction(current => current.pending === 'video' ? { ...current, pending: '' } : current)
    }
  }

  function participantJoined(event) {
    const expected = String(isDoctor ? appointment.patient.id : appointment.doctor.id)
    if (String(event.userContext?.id) === expected) { connectedParticipantId.current = event.id; setParticipantConnected(true) }
  }

  function participantLeft(event) {
    if (event.id === connectedParticipantId.current) { connectedParticipantId.current = null; setParticipantConnected(false) }
  }

  function leaveRoom() {
    videoJoinPending.current = false
    setVideoSession(null); setLocalJoined(false); setParticipantConnected(false); connectedParticipantId.current = null
  }

  async function confirmAction() {
    const kind = confirmation
    setConfirmation(null)
    if (kind === 'begin') await runAction('begin', () => beginAppointmentConsultation(appointment.id))
    if (kind === 'no-show') await runAction('no-show', () => markAppointmentNoShow(appointment.id))
  }

  async function saveClinicalDraft(draft) {
    if (clinicalPending) throw new Error('A clinical action is already in progress.')
    setClinicalPending('save')
    try {
      const { consultation } = await saveAppointmentConsultation(appointment.id, draft)
      setClinicalState({ key: clinicalKey, consultation, error: '' })
      setClinicalRevision(value => value + 1)
    } catch (error) {
      if (error.status === 409) {
        refresh()
        setClinicalVersion(value => value + 1)
      }
      throw error
    } finally {
      setClinicalPending('')
    }
  }

  async function finishClinicalConsultation() {
    if (clinicalPending) throw new Error('A clinical action is already in progress.')
    setClinicalPending('finish')
    try {
      await finishAppointmentConsultation(appointment.id)
      setClinicalVersion(value => value + 1)
      refresh()
    } finally {
      setClinicalPending('')
    }
  }

  const sharedDocsPanel = appointment ? <AppointmentDocumentsPanel appointment={appointment} isDoctor={isDoctor} key={appointmentScope} /> : null
  const hasClinicalRecord = shouldLoadClinical && clinicalState.key === clinicalKey && clinicalState.consultation
  function renderClinicalWorkspace(section = 'all') {
    if (hasClinicalRecord) {
      return <ClinicalWorkspace consultation={clinicalState.consultation} error={clinicalState.error} key={`${clinicalKey}:${clinicalRevision}`} onFinish={finishClinicalConsultation} onSave={saveClinicalDraft} pending={clinicalPending} sharedDocuments={section === 'all' ? sharedDocsPanel : null} visibleSection={section} />
    }
    return clinicalState.key !== clinicalKey
      ? <p className="clinical-loading" role="status">Loading consultation record…</p>
      : <div className="consultation-action-error" role="alert">
        <p>We couldn’t load this consultation record.</p>
        <button className="consultation-secondary-button" onClick={() => setClinicalVersion(value => value + 1)} type="button">Try again</button>
      </div>
  }
  const clinicalRecord = hasClinicalRecord
    ? isDoctor ? renderClinicalWorkspace() : <PatientConsultationRecord consultation={clinicalState.consultation} doctor={appointment.doctor} appointmentId={appointment.id} />
    : null
  const activeVideoSession = appointment?.status === 'booked' && !appointment.consultationFlow.consultationFinishedAt
    && videoSession?.scope === appointmentScope ? videoSession.session : null

  return <div className="appointment-detail-page min-h-screen"><PublicHeader editorial /><main className="appointment-detail-shell">
    <Link className="appointment-detail-back" to={isDoctor ? '/doctor/appointments' : '/appointments'}><span aria-hidden="true">←</span> {t('appointments.back')}</Link>
    {loading && <div aria-label={t('appointments.loadingDetails')} className="appointment-detail-loading animate-pulse"><div /><div /></div>}
    {!loading && state.error && <section className="appointment-detail-error"><h1>{t('appointments.detailError')}</h1><p>{state.error.message}</p><button onClick={refresh} type="button">{t('common.tryAgain')}</button></section>}
    {appointment && <AppointmentWorkspace action={action} appointment={appointment} clinicalWorkspace={activeVideoSession ? null : clinicalRecord} isDoctor={isDoctor} language={isDoctor ? 'en' : languageState.language} locale={locale} nowMs={nowMs} onCancel={() => setCancellationOpen(true)} onDeviceCheck={() => setDeviceCheckOpen(true)} onJoin={() => { setAction({ pending: '', error: '' }); setPreCallOpen(true) }} onMarkNoShow={() => setConfirmation('no-show')} onMarkReady={() => runAction('ready', () => markAppointmentReady(appointment.id))} onOpenRoom={() => runAction('open-room', () => openAppointmentRoom(appointment.id))} t={t} />}
    {appointment && !activeVideoSession && (!isDoctor || !hasClinicalRecord) && sharedDocsPanel}
    {!activeVideoSession && shouldLoadClinical && clinicalState.key !== clinicalKey && <p className="clinical-loading">{isDoctor ? 'Loading consultation record…' : t('consultation.loadingRecord')}</p>}
    {!activeVideoSession && shouldLoadClinical && clinicalState.key === clinicalKey && !clinicalState.consultation && <p className="consultation-action-error" role="alert">{isDoctor ? 'We couldn’t load this consultation record. Please try again later.' : t('consultation.recordError')}</p>}
  </main><PublicFooter />
  {cancellationOpen && appointment && (
    <CancellationDialog
      amountFormatted={formatFee(appointment.payment?.amountPaise != null ? appointment.payment.amountPaise / 100 : appointment.feeSnapshot, locale)}
      doctorRequired={isDoctor}
      isPaid={appointment.payment?.status === 'captured'}
      onClose={() => setCancellationOpen(false)}
      onConfirm={confirmCancellation}
    />
  )}
  {deviceCheckOpen && <DeviceCheckDialog forceEnglish={isDoctor} onClose={() => setDeviceCheckOpen(false)} />}
  {preCallOpen && appointment && <PreCallDialog appointment={appointment} error={action.error} forceEnglish={isDoctor} onClose={() => setPreCallOpen(false)} onJoin={enterRoom} pending={action.pending === 'video'} t={t} />}
  {activeVideoSession && appointment && <VideoRoom appointment={appointment} renderClinicalWorkspace={renderClinicalWorkspace} error={videoError} isDoctor={isDoctor} key={appointmentScope} localJoined={localJoined} onBegin={() => setConfirmation('begin')} onClose={leaveRoom} onConferenceLeft={leaveRoom} onLocalJoined={() => setLocalJoined(true)} onParticipantJoined={participantJoined} onParticipantLeft={participantLeft} onVideoError={error => setVideoError(error.message)} participantConnected={participantConnected} session={activeVideoSession} t={t} />}
  {confirmation === 'begin' && <ConfirmDialog confirmLabel="Begin consultation" heading="Begin clinical consultation?" message="This starts the MedReach consultation record for this appointment." onCancel={() => setConfirmation(null)} onConfirm={confirmAction} pending={action.pending === 'begin'} />}
  {confirmation === 'no-show' && appointment && <ConfirmDialog confirmLabel="Mark as no-show" heading="Mark patient as a no-show?" message={appointment.consultationFlow.readyAt ? `This patient marked themselves ready at ${stateTime(appointment.consultationFlow.readyAt)}. Are you sure you want to mark them as a no-show?` : 'The Patient will be notified that this appointment was marked as a no-show.'} onCancel={() => setConfirmation(null)} onConfirm={confirmAction} pending={action.pending === 'no-show'} />}
  </div>
}

function AppointmentWorkspace({ appointment, action, clinicalWorkspace, isDoctor, language, locale, nowMs, onCancel, onDeviceCheck, onJoin, onMarkNoShow, onMarkReady, onOpenRoom, t }) {
  const portrait = resolveDoctorPortrait(appointment.doctor)
  const flow = appointment.consultationFlow
  const isUpcoming = appointment.status === 'booked' && new Date(appointment.slot.startAt) > new Date()
  const canManage = flow.canCancel || (!isDoctor && flow.canReschedule)
  const initials = appointment.doctor.fullName.replace(/^Dr\.\s*/i, '').split(' ').slice(0, 2).map(part => part[0]).join('')
  return <div className="appointment-detail-workspace"><section aria-labelledby="appointment-detail-heading" className="appointment-detail-summary"><p className="appointment-detail-eyebrow">{isUpcoming ? t('appointments.upcomingConsultation') : t('appointments.pastConsultation')}</p><h1 id="appointment-detail-heading">{primaryDate(appointment.slot.startAt, locale)}</h1><p className="appointment-detail-primary-time">{formatAppointmentTime(appointment.slot.startAt, locale)} IST</p><div className="appointment-detail-doctor"><div className="appointment-detail-doctor__portrait">{portrait ? <img alt={t('doctorCard.portrait', { name: appointment.doctor.fullName })} src={portrait} /> : <span aria-hidden="true">{initials}</span>}</div><div><h2>{appointment.doctor.fullName}</h2><p>{appointment.doctor.specializations.map(item => specializationDisplayName(language, item.name)).join(' · ')}</p>{!isDoctor && <Link to={`/doctors/${appointment.doctor.id}`}>{t('appointments.viewDoctor')} <span aria-hidden="true">→</span></Link>}</div></div></section>
    <aside aria-labelledby="consultation-state-heading" className="appointment-state-panel"><p className="appointment-state-panel__eyebrow">{t('appointments.yourConsultation')}</p><h2 className="sr-only" id="consultation-state-heading">{t('appointments.stateLabel')}</h2><DisplayStatus appointment={appointment} t={t} /><div className="appointment-state-panel__schedule"><strong>{primaryDate(appointment.slot.startAt, locale)}</strong><span>{formatAppointmentTime(appointment.slot.startAt, locale)} IST</span><p>{t('booking.duration')} <span aria-hidden="true">·</span> {t('appointments.remote')}</p></div><p className="appointment-state-panel__fee">{formatFee(appointment.feeSnapshot, locale)}</p>
      <PaymentSummary feeSnapshot={appointment.feeSnapshot} locale={locale} payment={appointment.payment} t={t} />
      <ConsultationActions action={action} appointment={appointment} isDoctor={isDoctor} locale={locale} nowMs={nowMs} onDeviceCheck={onDeviceCheck} onJoin={onJoin} onMarkNoShow={onMarkNoShow} onMarkReady={onMarkReady} onOpenRoom={onOpenRoom} t={t} />
      {canManage && <div className="appointment-state-panel__management"><p>{t('appointments.manage')}</p>{!isDoctor && flow.canReschedule && <Link className="appointment-state-panel__reschedule" to={`/doctors/${appointment.doctor.id}?${new URLSearchParams({ rescheduleFrom: String(appointment.id) })}`}>{t('appointments.reschedule')} <span aria-hidden="true">→</span></Link>}{flow.canCancel && <button className="appointment-state-panel__cancel" onClick={onCancel} type="button">{isDoctor ? 'Cancel appointment' : t('appointments.cancel')}</button>}</div>}
      {appointment.status !== 'booked' && <p className="appointment-state-panel__past-note">{t('appointments.pastNote')}</p>}</aside>
    <p className="appointment-detail-reference">{t('appointments.reference', { id: appointment.id })}</p>{clinicalWorkspace && <div className="appointment-clinical-record">{clinicalWorkspace}</div>}
    {(appointment.cancellation || appointment.rescheduledFromAppointmentId || appointment.replacementAppointmentId) && <section aria-labelledby="history-heading" className="appointment-detail-history"><p className="appointment-detail-eyebrow">{t('appointments.historyTitle')}</p><h2 id="history-heading">{t('appointments.previousActivity')}</h2>{appointment.cancellation && <div><p>{t('appointments.cancelledAt', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(appointment.cancellation.cancelledAt)) })}</p>{appointment.cancellation.reason && <p><strong>{t('appointments.reason')}</strong> {appointment.cancellation.reason}</p>}</div>}{appointment.rescheduledFromAppointmentId && <p>{t('appointments.replaces')} <Link to={`/appointments/${appointment.rescheduledFromAppointmentId}`}>{t('appointments.appointmentNumber', { id: appointment.rescheduledFromAppointmentId })}</Link>.</p>}{appointment.replacementAppointmentId && <p>{t('appointments.replacedBy')} <Link to={`/appointments/${appointment.replacementAppointmentId}`}>{t('appointments.appointmentNumber', { id: appointment.replacementAppointmentId })}</Link>.</p>}</section>}
  </div>
}

export function ConsultationActions({ appointment, action, isDoctor, locale = 'en-IN', nowMs, onDeviceCheck, onJoin, onMarkNoShow, onMarkReady, onOpenRoom, t = (key, values) => translateMessage('en', key, values) }) {
  const flow = appointment.consultationFlow
  if (appointment.status !== 'booked') return null
  const active = Boolean(flow.consultationStartedAt && !flow.consultationFinishedAt)
  const beforeEnd = nowMs < new Date(flow.startCutoffAt).getTime()
  const canJoin = Boolean(flow.roomOpenedAt) && (active || beforeEnd)
  if (isDoctor) return <section aria-label="Doctor consultation actions" className="consultation-actions">
    {flow.readyAt && <div className="consultation-state-callout consultation-state-callout--ready"><strong>Patient Waiting</strong><span>Ready since {stateTime(flow.readyAt)}</span></div>}
    {active ? <div className="consultation-state-callout"><strong>Consultation in progress</strong><span>Your clinical workspace is ready below.</span></div> : flow.roomOpenedAt ? <div className="consultation-state-callout"><strong>Room opened</strong><span>Waiting for patient to connect.</span></div> : flow.canOpenRoom ? <button className="consultation-primary-button" disabled={Boolean(action.pending)} onClick={onOpenRoom} type="button">{action.pending === 'open-room' ? 'Opening room…' : 'Open consultation room →'}</button> : beforeEnd ? <div className="consultation-state-callout consultation-state-callout--quiet"><strong>Consultation room opens at {stateTime(flow.doctorRoomOpensAt)}</strong></div> : <div className="consultation-state-callout consultation-state-callout--quiet"><strong>The room-opening window has ended.</strong></div>}
    {canJoin && <button className="consultation-primary-button" disabled={Boolean(action.pending)} onClick={onJoin} type="button">Enter consultation room →</button>}
    {flow.canMarkNoShow && !flow.consultationId && <button className="consultation-text-button" disabled={Boolean(action.pending)} onClick={onMarkNoShow} type="button">Mark patient as no-show</button>}
    {action.error && <p className="consultation-action-error" role="alert">{action.error}</p>}
  </section>
  const beforeCheckIn = nowMs < new Date(flow.checkInOpensAt).getTime()
  return <section aria-label={t('common.patientConsultationActions')} className="consultation-actions">
    {active && <div className="consultation-state-callout"><strong>{t('consultation.inProgress')}</strong><span>{t('consultation.reenter')}</span></div>}
    {flow.readyAt && <div className="consultation-state-callout consultation-state-callout--ready"><strong>{t('consultation.checkedIn')}</strong><span>{t('consultation.doctorSees')}</span><small>{t('consultation.readySince', { time: stateTime(flow.readyAt, locale) })}</small></div>}
    {!flow.roomOpenedAt && flow.readyAt && <p className="consultation-waiting-copy">{t('consultation.waitingForDoctor')}</p>}
    {!flow.readyAt && flow.canMarkReady && <button className="consultation-primary-button" disabled={Boolean(action.pending)} onClick={onMarkReady} type="button">{action.pending === 'ready' ? t('consultation.checkingIn') : t('consultation.ready')}</button>}
    {!flow.readyAt && !flow.canMarkReady && beforeCheckIn && <div className="consultation-state-callout consultation-state-callout--quiet"><strong>{t('consultation.checkInAt', { time: stateTime(flow.checkInOpensAt, locale) })}</strong><span>{t('consultation.checkInCopy')}</span></div>}
    {canJoin && <><div className="consultation-state-callout"><strong>{t('consultation.roomOpen')}</strong></div><button className="consultation-primary-button" disabled={Boolean(action.pending)} onClick={onJoin} type="button">{t('consultation.joinButton')}</button></>}
    <button className="consultation-text-button" onClick={onDeviceCheck} type="button">{t('consultation.testDevices')}</button>
    {action.error && <p className="consultation-action-error" role="alert">{action.error}</p>}
  </section>
}
