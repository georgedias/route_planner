import { Controller, Get, Header } from '@nestjs/common'
import { buildMetadata } from '../buildMetadata'
@Controller('version')
export class VersionController {
 @Get() @Header('Cache-Control','no-store')
 version() { return {...buildMetadata, environment: process.env.ERP_RENDER_HOSTED === 'true' ? 'hosted' : process.env.NODE_ENV === 'production' ? 'production' : 'local'} }
}
