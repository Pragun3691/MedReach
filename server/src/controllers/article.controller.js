import { AppError } from '../errors/app-error.js'

function sendCoverImage(response, image) {
  response.set('Content-Type', image.contentType)
  response.set('Cache-Control', 'no-store')
  response.set('X-Content-Type-Options', 'nosniff')
  response.set('Content-Length', String(image.sizeBytes))
  response.status(200).send(image.buffer)
}

export function createArticleController(service) {
  return {
    async listCategories(_request, response) {
      response.status(200).json(await service.listCategories())
    },

    async listPublic(request, response) {
      response.status(200).json(await service.listPublic(request.query))
    },

    async getPublicById(request, response) {
      response.status(200).json(await service.getPublicById(request.params.id))
    },

    async listForDoctor(request, response) {
      response.status(200).json(await service.listForDoctor(request.authUser.id, request.query))
    },

    async createDraft(request, response) {
      response.status(201).json(await service.createDraft(request.authUser.id, request.body))
    },

    async getForDoctor(request, response) {
      response.status(200).json(await service.getForDoctor(request.authUser.id, request.params.id))
    },

    async update(request, response) {
      response.status(200).json(await service.update(request.authUser.id, request.params.id, request.body))
    },

    async submit(request, response) {
      response.status(200).json(await service.submit(request.authUser.id, request.params.id, request.body))
    },

    async withdraw(request, response) {
      response.status(200).json(await service.withdraw(request.authUser.id, request.params.id, request.body))
    },

    async listForAdmin(request, response) {
      response.status(200).json(await service.listForAdmin(request.authUser.id, request.query))
    },

    async getForAdmin(request, response) {
      response.status(200).json(await service.getForAdmin(request.authUser.id, request.params.id))
    },

    async approve(request, response) {
      response.status(200).json(await service.approve(request.authUser.id, request.params.id, request.body))
    },

    async reject(request, response) {
      response.status(200).json(await service.reject(request.authUser.id, request.params.id, request.body))
    },

    async archive(request, response) {
      response.status(200).json(await service.archive(request.authUser.id, request.params.id, request.body))
    },

    async listRevisionsForAdmin(request, response) {
      response.status(200).json(await service.listRevisionsForAdmin(request.authUser.id, request.params.id))
    },

    async listModerationEventsForAdmin(request, response) {
      response.status(200).json(await service.listModerationEventsForAdmin(request.authUser.id, request.params.id))
    },

    async preliminaryCoverUploadCheck(request, _response, next) {
      try {
        if (typeof service.assertCoverUploadEligible === 'function') {
          await service.assertCoverUploadEligible(request.authUser.id, request.params.id)
        }
        next()
      } catch (error) {
        next(error)
      }
    },

    async uploadCover(request, response) {
      if (request.coverUploadLimiter && !request.coverUploadLimiter.beginProcessing()) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Upload request was aborted before processing.')
      }
      try {
        response.status(200).json(await service.uploadCover(request.authUser.id, request.params.id, request.coverUpload))
      } finally {
        request.coverUploadLimiter?.release()
      }
    },

    async removeCover(request, response) {
      response.status(200).json(await service.removeCover(request.authUser.id, request.params.id, request.body))
    },

    async getCoverForDoctor(request, response) {
      sendCoverImage(response, await service.getCoverForDoctor(request.authUser.id, request.params.id))
    },

    async getCoverForAdmin(request, response) {
      sendCoverImage(response, await service.getCoverForAdmin(request.authUser.id, request.params.id, request.query))
    },

    async getPublicCover(request, response) {
      sendCoverImage(response, await service.getPublicCover(request.params.id, request.query))
    },
  }
}
