import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CatCtasEntity } from './cat-ctas.entity';
import { CatCtasController } from './cat-ctas.controller';
import { CatCtasService } from './cat-ctas.service';
import { AccessModule } from '../access/access.module';
import { ExplicitFrontTotalGuard } from '../access/explicit-front-total.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([CatCtasEntity]),
    AccessModule,
  ],
  controllers: [CatCtasController],
  providers: [CatCtasService, ExplicitFrontTotalGuard],
})
export class CatCtasModule {}
