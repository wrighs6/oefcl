// Synthetic pages mirroring the real site's markup (captured 2026-11-27).
// Names and numbers are fictional.

export const searchResultsHtml = `<!DOCTYPE html><html><body>
<div class="card-body bg-white text-dark">
  <div id="resultsDiv">
    <div class="table-responsive" id="responsiveTable">
      <table class="table" id="verificationResultTable" summary="Verification Search Results">
        <thead class="table-primary">
          <tr><th scope="col">Name</th><th scope="col">Certification Number</th><th scope="col">City, State</th><th scope="col">County</th><th scope="col">Action</th></tr>
        </thead>
          <tr>
            <td row-header="Name" data-title="Name">
                Jane               Q&#39;Doe-Smith
            </td>
            <td row-header="Certification Number" data-title="Cert Number">
                &nbsp;123456                                </td>
            <td row-header="City, State" data-title="City, State">&nbsp;Springfield,
                Ohio</td>
            <td row-header="County" data-title="County">&nbsp;Clark</td>
            <td row-header="Action" data-title="Action">
<form action="/EMSProviders/Verification/Index/Details" method="post"><input name="__RequestVerificationToken" type="hidden" value="TOKEN-abc_123" /><input id="SearchInfo_CertNumber" name="SearchInfo.CertNumber" type="hidden" value="123456" /><input id="SearchInfo_LastName" name="SearchInfo.LastName" type="hidden" value="" />                                        <input type="hidden" id="personId" name="personId" value="999001" />
                <button type="submit" id="123456 " class="btn btn-info me-2"><i class="fa fa-list" aria-hidden="true"></i> Detail</button>
</form>            </td>
          </tr>
      </table>
    </div>
  </div>
</div>
</body></html>`;

export const noResultsHtml = `<!DOCTYPE html><html><body>
<div id="resultsDiv">
  <div class="alert alert-warning"><b>No Result(s) Found</b></div>
</div>
</body></html>`;

export const detailsHtml = `<!DOCTYPE html><html><body>
<div id="contactInformation">
  <div class="row"><label for="fullName"><strong>Name</strong></label>
    <div class="col-7 align-content-center" id="fullName">
        Jane Q&#39;Doe-Smith
    </div></div>
  <div class="row"><label for="certNo"><strong>Cert Number</strong></label>
    <div class="col-7 align-content-center" id="certNo">
123456 </div></div>
  <div class="row"><label for="city"><strong>Resident City</strong></label>
    <div class="col-7 align-content-center" id="city">
        Springfield
    </div></div>
  <div class="row"><label for="state"><strong>Resident State</strong></label>
    <div class="col-7 align-content-center" id="state">
        Ohio
    </div></div>
  <div class="row"><label for="county"><strong>Resident County</strong></label>
    <div class="col-7 align-content-center" id="county">
        Clark
    </div></div>
</div>
<table class="table" id="providerCertifcationsTable" summary="Provider Certifications">
  <thead class="table-primary">
    <tr><th>Certification Level</th><th>Status</th><th>Effective Date</th><th>Expiration Date</th><th>Additional Information</th></tr>
  </thead>
    <tr>
        <td data-title="Certification">
            Emergency Medical Technician
        </td>
        <td data-title="Status" style=>
            Active
        </td>
        <td data-title="Effective">
7/22/2024
            &nbsp;
        </td>
        <td data-title="Expires">
7/22/2027
        </td>
        <td data-title="Info">
            &nbsp;
        </td>
    </tr>
    <tr>
        <td data-title="Certification">Firefighter II</td>
        <td data-title="Status" style=>Inactive</td>
        <td data-title="Effective">7/22/2021</td>
        <td data-title="Expires">7/22/2024</td>
        <td data-title="Info"><span>See <b>note</b></span></td>
    </tr>
</table>
</body></html>`;

export const maintenanceHtml = `<!DOCTYPE html><html><body><h1>Down for maintenance</h1></body></html>`;
