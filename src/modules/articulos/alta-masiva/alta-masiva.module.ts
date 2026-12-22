import { Module } from '@nestjs/common';
import { AltaMasivaController } from './alta-masiva.controller';
import { AltaMasivaService } from './alta-masiva.service';
import { AccessModule } from '../../access/access.module';
import { DatArtAccess } from '../../datart/datart-access';

@Module({
  imports: [AccessModule],
  controllers: [AltaMasivaController],
  providers: [AltaMasivaService, DatArtAccess],
})
export class AltaMasivaModule {}
