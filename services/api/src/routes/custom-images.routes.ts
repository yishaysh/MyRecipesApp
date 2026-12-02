import { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { AuthService, UserSession } from '../services/auth.service.js';
import {
  CUSTOM_IMAGE_KEY_REGEX,
  CustomImageError,
  CustomImageService,
} from '../services/custom-image.service.js';

const UPLOAD_ROUTE_BODY_LIMIT_BYTES = 2 * 1024 * 1024; // 2 MB

function getSession(request: FastifyRequest, reply: FastifyReply): UserSession | null {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    reply.status(401).send({ error: 'UNAUTHORIZED', message: 'יש להתחבר לחשבון כדי לבצע פעולה זו.' });
    return null;
  }
  const token = authHeader.substring(7);
  const session = AuthService.verifySessionToken(token);
  if (!session) {
    reply.status(401).send({ error: 'UNAUTHORIZED', message: 'פג תוקף ההתחברות. אנא התחברו מחדש.' });
    return null;
  }
  return session;
}

function handleCustomImageError(reply: FastifyReply, err: unknown) {
  if (err instanceof CustomImageError) {
    return reply.status(err.statusCode).send({
      ok: false,
      error: err.code,
      message: err.message,
    });
  }
  console.error('[CustomImageRouteError]', err);
  return reply.status(500).send({
    ok: false,
    error: 'INTERNAL_ERROR',
    message: 'אירעה שגיאה בשרת בעת שמירת התמונה. נסו שוב בעוד רגע.',
  });
}

export const customImagesRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  // POST /api/v1/recipes/:id/custom-image - Upload or replace owner's custom recipe photo
  fastify.post(
    '/api/v1/recipes/:id/custom-image',
    { bodyLimit: UPLOAD_ROUTE_BODY_LIMIT_BYTES },
    async (request, reply) => {
      const session = getSession(request, reply);
      if (!session) return;

      const { id } = request.params as { id: string };
      const body = (request.body || {}) as {
        fullBase64?: unknown;
        fullMimeType?: unknown;
        thumbBase64?: unknown;
        thumbMimeType?: unknown;
      };

      try {
        const result = await CustomImageService.uploadCustomImage({
          userId: session.userId,
          recipeId: id,
          fullBase64: body.fullBase64,
          fullMimeType: body.fullMimeType,
          thumbBase64: body.thumbBase64,
          thumbMimeType: body.thumbMimeType,
        });

        return reply.status(200).send({
          ok: true,
          customImageUrl: result.customImageUrl,
          customThumbUrl: result.customThumbUrl,
        });
      } catch (err) {
        return handleCustomImageError(reply, err);
      }
    }
  );

  // DELETE /api/v1/recipes/:id/custom-image - Delete custom photo and restore original fallback URL
  fastify.delete('/api/v1/recipes/:id/custom-image', async (request, reply) => {
    const session = getSession(request, reply);
    if (!session) return;

    const { id } = request.params as { id: string };

    try {
      const result = await CustomImageService.deleteCustomImage(session.userId, id);
      return reply.status(200).send({
        ok: true,
        imageUrl: result.imageUrl,
      });
    } catch (err) {
      return handleCustomImageError(reply, err);
    }
  });

  // GET /api/v1/media/custom/:key - Public immutable binary read for custom recipe photos
  fastify.get('/api/v1/media/custom/:key', async (request, reply) => {
    const { key } = request.params as { key: string };
    const cleanKey = String(key || '').trim();

    if (!CUSTOM_IMAGE_KEY_REGEX.test(cleanKey)) {
      return reply.status(400).send({
        error: 'INVALID_IMAGE_KEY',
        message: 'מזהה תמונה לא תקין.',
      });
    }

    try {
      const img = await CustomImageService.getImageByKey(cleanKey);
      if (!img) {
        return reply.status(404).send({
          error: 'IMAGE_NOT_FOUND',
          message: 'התמונה לא נמצאה.',
        });
      }

      return reply
        .header('Cache-Control', 'public, max-age=31536000, immutable')
        .header('X-Content-Type-Options', 'nosniff')
        .type(img.mimeType)
        .send(img.buffer);
    } catch (err) {
      return handleCustomImageError(reply, err);
    }
  });
};
