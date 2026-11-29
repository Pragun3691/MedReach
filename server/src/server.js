import { createApp } from './app.js'
import { env } from './config/env.js'
import { startMedicalNewsRefreshJob } from './jobs/medical-news-refresh.job.js'
import { startRecurringAvailabilityExtender } from './jobs/recurring-availability-extender.job.js'

const app = createApp()
let recurringAvailabilityExtender
let medicalNewsRefreshJob
const server = app.listen(env.PORT, '0.0.0.0', () => {
  console.log(`MedReach API listening on port ${env.PORT}`)
  recurringAvailabilityExtender = startRecurringAvailabilityExtender()
  medicalNewsRefreshJob = startMedicalNewsRefreshJob()
})

function shutdown(signal) {
  console.log(`${signal} received. Closing MedReach API.`)
  recurringAvailabilityExtender?.stop()
  medicalNewsRefreshJob?.stop()
  server.close((error) => {
    if (error) {
      console.error(error)
      process.exit(1)
    }

    process.exit(0)
  })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
