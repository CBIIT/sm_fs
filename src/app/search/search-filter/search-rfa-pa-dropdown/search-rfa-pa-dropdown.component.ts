import { Component, Input, OnInit } from '@angular/core';
import { ControlContainer, NgForm } from '@angular/forms';
import { CancerActivityControllerService } from '@cbiit/i2erefws-lib';
import { DropdownOption } from '../../../shared/dropdown-option';


@Component({
  selector: 'app-search-rfa-pa-dropdown',
  templateUrl: './search-rfa-pa-dropdown.component.html',
  styleUrls: ['./search-rfa-pa-dropdown.component.css'],
  viewProviders: [{ provide: ControlContainer, useExisting: NgForm }],
})
export class SearchRfaPaDropdownComponent implements OnInit {

  constructor(private caService: CancerActivityControllerService) { }

  @Input()
  parentForm: NgForm; // optional

  data: Array<DropdownOption>;


  ngOnInit(): void {
    this.caService.getRfaPaNoticesList().subscribe(
      result => {
        const rfapaResults: Array<DropdownOption> = [];
        for (const entry of result) {
          rfapaResults.push({
            id: entry.noticeNumber, text: entry.noticeNumber
          });
        }
        this.data = rfapaResults;
      }, error => {
        console.error('HttpClient get request error for----- ' + error.message);
      });
  }
}
