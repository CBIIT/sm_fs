import { NgModule } from '@angular/core';
import { HttpClientTestingModule } from '@angular/common/http/testing';
import { FormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { NgSelectModule } from '@ng-select/ng-select';
import { DropdownDirective } from '../shared/dropdown.directive';
import { LoggerTestingModule } from 'ngx-logger/testing';
import { I2ecuiLibModule, PROPERTIES_APP_NAME, PROPERTIES_ENVIRONMENT } from '@cbiit/i2ecui-lib';
import { ApiModule as CommonApiModule } from '@cbiit/i2ecommonws-lib';
import { ApiModule as FSApiModule } from '@cbiit/i2efsws-lib';
import { ApiModule as RefApiModule } from '@cbiit/i2erefws-lib';
import { environment } from 'src/environments/environment';

/**
 * Supplies what AppModule normally provides at the root (HTTP, logger, router, forms, ng-select,
 * common UI library, generated API clients and app properties tokens) so component specs
 * can instantiate components that inject the app's singleton models and services.
 */
@NgModule({
  imports: [
    HttpClientTestingModule,
    LoggerTestingModule,
    RouterTestingModule,
    FormsModule,
    NgSelectModule,
    DropdownDirective,
    I2ecuiLibModule,
    CommonApiModule,
    FSApiModule,
    RefApiModule
  ],
  exports: [
    RouterTestingModule,
    FormsModule,
    NgSelectModule,
    DropdownDirective,
    I2ecuiLibModule
  ],
  providers: [
    { provide: PROPERTIES_APP_NAME, useValue: 'FUNDING-SELECTIONS' },
    { provide: PROPERTIES_ENVIRONMENT, useValue: environment }
  ]
})
export class AppTestingModule { }