import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger } from '@nestjs/common';
import { AppModule } from './app/app.module';
import { mountMcp } from './app/mcp/mountMcp';

const logger = new Logger('Main');

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const config = new DocumentBuilder()
    .setTitle('Coresa API')
    .setDescription('Sincroniza el catálogo Coresa hacia internal-api')
    .setVersion('1.0')
    .addApiKey(
      { type: 'apiKey', name: 'x-internal-api-key', in: 'header' },
      'internal-api-key',
    )
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  mountMcp(app);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);

  logger.log(`App running on http://localhost:${port}`);
  logger.log(`Swagger on http://localhost:${port}/api`);
}

void bootstrap();
