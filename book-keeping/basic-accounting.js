const getWhen = (date, englishFormat) => {
    var year = date.getFullYear();

    var month = (1 + date.getMonth()).toString();
    month = month.length > 1 ? month : '0' + month;

    var day = date.getDate().toString();
    day = day.length > 1 ? day : '0' + day;
    
    if (englishFormat) {
        return day + '/' + month + '/' + year;
    }

    return year + '-' + month + '-' + day;
};

const defaultCostPerMile = 0.45;
const moneyRegEx = new RegExp(/^[0-9]+(\.[0-9]{2}){0,1}$/);
const milesRegEx = new RegExp(/^[0-9]+(\.[0-9]{1,2}){0,1}$/);
const emailRegEx = new RegExp(/^[\w-\.]+@([\w-]+\.)+[\w-]{2,4}$/);
const intRegEx = new RegExp(/^\d+$/);
var openRequest;
var db;
var miles = 0;
var addingCustomerForBookEntry = false;
var bookEntry;
var expense;
var customer;
var allCustomers = [];
var allCustomersDictionary = {};
const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const reversedMonthNames = [...monthNames].reverse();
var defaultWhen = getWhen(new Date());
var currentView = 'entries';
var setting;
var deletingExpense = false;
var deletingBookEntry = false;

const updateValidationIndicator = (id, valid) => {
    removeValidationStatus(id);
    const containerId = '#' + id + 'Container';
    if (valid) {
        $(containerId).addClass('has-success');
    } else {
        $(containerId).addClass('has-danger');
    }
};

const hasValue = value => value.trim().length > 0;

// stops characters like < and & in names or summaries breaking the tables
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const hasValidMoneyValue = value => moneyRegEx.test(value);

const hasValidMilesValue = value => milesRegEx.test(value);

const hasValidInteger = value => intRegEx.test(value);

// Completes a partly typed time and returns HH:MM, or null if invalid. Work runs 09:00-21:00,
// so a single digit hour of 1-8 means the afternoon (2 -> 14:00), but 08:10 typed in full stays 08:10.
// e.g. 10 -> 10:00, 103 -> 10:30, 930 -> 09:30, 215 -> 14:15, 1430 -> 14:30, 9.15 -> 09:15
const normaliseTime = value => {
    const toTime = (hourText, minutes) => {
        let hour = parseInt(hourText, 10);
        if (hourText.length === 1 && hour >= 1 && hour <= 8) hour += 12;
        if (hour > 23 || minutes > 59) return null;
        return String(hour).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');
    };

    // a single minute digit means tens, e.g. 10:3 -> 10:30
    const toMinutes = text => text.length === 0 ? 0 : text.length === 1 ? parseInt(text, 10) * 10 : parseInt(text, 10);

    const text = value.trim();

    const separated = /^(\d{1,2})[:.](\d{0,2})$/.exec(text);
    if (separated) return toTime(separated[1], toMinutes(separated[2]));

    if (!/^\d{1,4}$/.test(text)) return null;

    switch (text.length) {
        case 1:
            return toTime(text, 0);
        case 2:
            return parseInt(text, 10) <= 23 ? toTime(text, 0) : toTime(text[0], toMinutes(text[1]));
        case 3: {
            // HH + tens of minutes (103 -> 10:30) or H + MM (215 -> 14:15): prefer whichever lands on a quarter hour
            const candidates = [[text.slice(0, 2), toMinutes(text[2])], [text[0], toMinutes(text.slice(1))]]
                .map(([hour, minutes]) => ({ time: toTime(hour, minutes), quarter: minutes % 15 === 0 }))
                .filter(candidate => candidate.time !== null);
            const best = candidates.find(candidate => candidate.quarter) || candidates[0];
            return best ? best.time : null;
        }
        default:
            return toTime(text.slice(0, 2), parseInt(text.slice(2), 10));
    }
};

const hasValidTime = value => normaliseTime(value) !== null;

const setWhenTime = time => {
    $('#whenTimeText').val(time);
    $('#whenTime').val(time);
};

const hasValidEmail = value => {
    value = value.trim();
    return value.length === 0 || emailRegEx.test(value);
};

const validate = (id, validation) => {
    var valid = validation($('#' + id).val());
    updateValidationIndicator(id, valid);
};

const addValidation = (id, validation) => {
    $('#' + id).blur(() => {
        validate(id, validation);
    });

    $('#' + id).change(() => {
        validate(id, validation);
    });
};

const scrollToTop = () => {
    $('#scrollTo')[0].scrollIntoView();
};

const addDbRecord = (table, record) => {
    return new Promise((resolve, reject) => {
        let transaction = db.transaction(table, "readwrite");
        let store = transaction.objectStore(table);

        let request = store.add(record);

        request.onsuccess = e => {
            resolve(e.target.result);
        };

        request.onerror = e => {
            reject(e);
        };
    });
};

const updateDbRecord = (table, record) => {
    return new Promise((resolve, reject) => {
        let transaction = db.transaction(table, "readwrite");
        let store = transaction.objectStore(table);

        let request = store.put(record);

        request.onsuccess = e => {
            resolve(e.target.result);
        };

        request.onerror = e =>{
            reject(e);
        };
    });
};

const deleteDbRecord = (table, id) => {
    return new Promise((resolve, reject) => {
        var transaction = db.transaction(table, "readwrite");
        var store = transaction.objectStore(table);

        var request = store.delete(id);

        request.onsuccess = e => {
            resolve();
        };

        request.onerror = e =>{
            reject(e);
        };
    });
};

const getDbRecord = async (table, id) => {
    return new Promise((resolve, reject) => {
        var transaction = db.transaction(table, "readwrite");
        var store = transaction.objectStore(table);
        var record = store.get(id);

        record.onsuccess = function() {
            resolve(record.result);
        };

        record.onerror = e =>{
            reject(e);
        };
    });
}

const processDbCursor = (request, resolve) => {
    let results = [];
    return () => {
        let cursor = request.result;
        if (cursor) {
            results.push(cursor.value);
            cursor.continue();
        } else {
            resolve(results);
        }
    };
};

const addCustomer = customer => addDbRecord('customer', customer);

const addSetting = setting => addDbRecord('settings', setting);

const addBookEntry = bookEntry => addDbRecord('bookEntry', bookEntry);

const addExpense = expense => addDbRecord('expenses', expense);

const updateBookEntryRecord = bookEntry => updateDbRecord('bookEntry', bookEntry);

const updateSettingRecord = setting => updateDbRecord('settings', setting);

const updateExpenseRecord = expense => updateDbRecord('expenses', expense);

const updateCustomerRecord = customer => updateDbRecord('customer', customer);

const updateQueryString = () => {
    const params = new URLSearchParams(location.search);
    params.set('view', currentView);
    params.set('from', $('#fromDate').val());
    params.set('to', $('#toDate').val());
    params.set('display', $('#entriesDisplay').val());

    // each view only keeps its own filters
    const onEntries = currentView === 'entries';
    const onCustomers = currentView === 'customers';
    const setOrDelete = (name, value) => value ? params.set(name, value) : params.delete(name);
    setOrDelete('year', onEntries && $('#year').val());
    setOrDelete('month', onEntries && $('#month').val());
    setOrDelete('search', onEntries && $('#bookEntryFilter').val().trim());
    setOrDelete('customerSearch', onCustomers && $('#customerFilter').val().trim());

    history.replaceState(null, '', '?' + params.toString());
};

const selectOptionIfPresent = (selectId, value) => {
    if (!value) return false;
    const exists = $('#' + selectId + ' option').filter((i, option) => option.value === value).length > 0;
    if (exists) $('#' + selectId).val(value).change();
    return exists;
};

const restoreEntryFilters = async params => {
    const search = params.get('search');

    if (search) {
        $('#findBookEntries').show();
        $('#bookEntryFilter').val(search);
        await findBookEntries();
    }

    selectOptionIfPresent('year', params.get('year'));
    selectOptionIfPresent('month', params.get('month'));
    updateQueryString();
};

const restoreCustomerFilter = params => {
    const search = params.get('customerSearch');

    if (search) {
        $('#customerFilter').val(search);
        findCustomer2();
    }
};

const setCurrentView = view => {
    currentView = view;
    updateQueryString();
};

const isValidDateString = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && !isNaN(new Date(value));

const initialiseDateFilters = params => {
    const from = params.get('from');
    const to = params.get('to');

    if (isValidDateString(from) && isValidDateString(to)) {
        $('#fromDate').val(from);
        $('#toDate').val(to);
        return;
    }

    const today = new Date();
    $('#toDate').val(getWhen(today));
    $('#fromDate').val(getWhen(new Date(today.getFullYear(), today.getMonth() - (setting.numberOfMonthsToShow - 1), 1)));
};

const showInitialView = async params => {
    switch (params.get('view')) {
        case 'customers': await customers(); restoreCustomerFilter(params); break;
        case 'expenses': expenses(); break;
        case 'charts': google.charts.setOnLoadCallback(charts); break;
        case 'tools': tools(); break;
        case 'settings': showSettings(); break;
        default: await populateBookEntries(); await restoreEntryFilters(params);
    }
};

const dateFiltersChanged = () => {
    updateQueryString();

    if (currentView === 'entries') {
        populateBookEntries();
    }

    if (currentView === 'expenses') {
        expenses();
    }

    if (currentView === 'charts') {
        charts();
    }
};

const dateFilters = () => {
    $('#fromDate').change(function() {
        dateFiltersChanged();
    });

    $('#toDate').change(function() {
        dateFiltersChanged();
    });
}

// forBookEntry: once added, return to the book entry form with the new customer selected
const showCreateCustomer = (forBookEntry, name) => {
    addingCustomerForBookEntry = forBookEntry;
    $('#bookEntries').hide();
    $('#bookEntry').hide();
    $('#createCustomerError').hide();
    $('#customers').hide();
    $('#name').val(name);
    $('#addressLine1').val('');
    $('#town').val('March');
    $('#postcode').val('-');
    $('#miles').val('0');
    $('#createCustomer').show();
    $('#updateCustomer').hide();
    $('#customerDetails').show();

    removeValidationStatus('name');
    removeValidationStatus('addressLine1');
    removeValidationStatus('town');
    removeValidationStatus('postcode');
    removeValidationStatus('miles');

    $('#name').focus();
};

function createCustomer() {
    addValidation('name', hasValue);
    addValidation('addressLine1', hasValue);
    addValidation('town', hasValue);
    addValidation('postcode', hasValue);
    addValidation('miles', hasValidMilesValue);

    $('#createCustomerModal').click(() => showCreateCustomer(false, ''));
    $('#createCustomerModal2').click(() => showCreateCustomer(false, ''));

    $('#createCustomer').click(async () => {
        $('#createCustomerError').hide();
        var name = $('#name').val().trim();
        var addressLine1 = $('#addressLine1').val().trim();
        var town = $('#town').val().trim();
        var postcode = $('#postcode').val().trim();
        var miles = $('#miles').val().trim();

        validate('name', hasValue);
        validate('addressLine1', hasValue);
        validate('town', hasValue);
        validate('postcode', hasValue);
        validate('miles', hasValidMilesValue);

        if (name.length === 0 || addressLine1.length === 0 || town.length === 0 || postcode.length === 0 || !milesRegEx.test(miles)) return;

        var customer = {
            name: name,
            addressLine1: addressLine1,
            town: town,
            postcode: postcode,
            miles: parseFloat(miles),
            full: (name + addressLine1 + town + postcode).toLowerCase()
        };
        
        var id = await addCustomer(customer);

        allCustomers = await getAllCustomers();

        buildCustomersDictionary(allCustomers);

        $('#customerDetails').hide();
        scrollToTop();

        if (addingCustomerForBookEntry) {
            addingCustomerForBookEntry = false;
            setBookEntryCustomer(allCustomersDictionary[id]);
            return;
        }

        customers();
    });
}

const editCustomer = async id => {
    customer = await getCustomerById(id);
    $('#bookEntries').hide();
    $('#createCustomerError').hide();
    $('#customerDetails').hide();
    $('#bookEntry').hide();
    $('#createBookEntry').hide();
    $('#customers').hide();

    $('#createCustomer').hide();
    $('#updateCustomer').show();
    $('#customerDetails').show();

    $('#name').val(customer.name);
    $('#addressLine1').val(customer.addressLine1);
    $('#town').val(customer.town);
    $('#postcode').val(customer.postcode);
    $('#miles').val(customer.miles);

    // could be an array supplied
    removeValidationStatus('name');
    removeValidationStatus('addressLine1');
    removeValidationStatus('town');
    removeValidationStatus('postcode');
    removeValidationStatus('miles');

    $('#name').focus();
};

const updateCustomer = () => {
    $('#updateCustomer').click(async () => {
        var name = $('#name').val().trim();
        var addressLine1 = $('#addressLine1').val().trim();
        var town = $('#town').val().trim();
        var postcode = $('#postcode').val().trim();
        var miles = $('#miles').val().trim();

        validate('name', hasValue);
        validate('addressLine1', hasValue);
        validate('town', hasValue);
        validate('postcode', hasValue);
        validate('miles', hasValidMilesValue);

        if (name.length === 0 || addressLine1.length === 0 || town.length === 0 || postcode.length === 0 || !milesRegEx.test(miles)) {
            return;
        }

        customer.name = name;
        customer.addressLine1 = addressLine1;
        customer.town = town;
        customer.postcode = postcode;
        customer.miles = parseFloat(miles);
        customer.full = (name + addressLine1 + town + postcode).toLowerCase();

        await updateCustomerRecord(customer);

        $('#customerDetails').hide();
        scrollToTop();
        customers();
    });
};

// --- quick book entry: customer search, time default, prefill and Add & Next ---

var editingBookEntry = false;
var customerSuggestions = [];
var highlightedSuggestion = 0;
var lastPrefill = { summary: '', amount: '' };

const getBookEntriesOn = date => new Promise((resolve, reject) => {
    const index = db.transaction('bookEntry', 'readonly').objectStore('bookEntry').index('when');
    const request = index.openCursor(IDBKeyRange.bound(new Date(date + 'T00:00:00'), new Date(date + 'T23:59:59')), 'prev');
    request.onsuccess = processDbCursor(request, resolve);
    request.onerror = e => reject(e);
});

// next 15 minute slot after the latest entry on the date, or 09:00 if there are none
const getDefaultTimeFor = async date => {
    const entries = await getBookEntriesOn(date);

    if (entries.length === 0) return '09:00';

    const latest = entries[0].when;
    const minutes = Math.floor((latest.getHours() * 60 + latest.getMinutes()) / 15) * 15 + 15;

    if (minutes >= 24 * 60) return String(latest.getHours()).padStart(2, '0') + ':' + String(latest.getMinutes()).padStart(2, '0');

    return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
};

const setDefaultTime = async () => {
    const date = $('#when').val();
    if (date.length === 0) return;
    setWhenTime(await getDefaultTimeFor(date));
};

const hideCustomerSuggestions = () => {
    $('#customerSuggestions').hide();
    customerSuggestions = [];
};

const renderCustomerSuggestions = () => {
    const text = $('#customer').val().trim();

    if (text.length === 0) {
        hideCustomerSuggestions();
        return;
    }

    const filter = text.toLowerCase();
    const matches = allCustomers.filter(c => c.full.indexOf(filter) !== -1 || c.friendly.toLowerCase().indexOf(filter) !== -1).slice(0, 10);

    customerSuggestions = matches.map(c => ({ customer: c })).concat([{ addNew: text }]);

    if (highlightedSuggestion >= customerSuggestions.length) highlightedSuggestion = 0;

    let html = '';
    customerSuggestions.forEach((suggestion, i) => {
        if (suggestion.addNew !== undefined && i > 0) html += '<li role="separator" class="divider"></li>';
        const label = suggestion.customer ? escapeHtml(suggestion.customer.friendly) : '+ Add new customer "' + escapeHtml(suggestion.addNew) + '"';
        html += '<li' + (i === highlightedSuggestion ? ' class="active"' : '') + '><a href="#" data-index="' + i + '">' + label + '</a></li>';
    });

    $('#customerSuggestions').html(html).show();
};

const chooseCustomerSuggestion = index => {
    const suggestion = customerSuggestions[index];
    if (!suggestion) return;

    hideCustomerSuggestions();

    if (suggestion.customer) {
        setBookEntryCustomer(suggestion.customer);
    } else {
        showCreateCustomer(true, suggestion.addNew);
    }
};

const getLatestBookEntryForCustomer = async customerId => {
    const entries = await getAllBookEntries(true);
    return entries.find(entry => entry.customerId === customerId);
};

// copies summary and amount from the customer's latest entry, without overwriting anything typed
const prefillFromLatestEntry = async customerId => {
    const latest = await getLatestBookEntryForCustomer(customerId);
    const next = latest ? { summary: latest.summary, amount: latest.amount.toFixed(2) } : { summary: '', amount: '' };

    if ($('#summary').val() === '' || $('#summary').val() === lastPrefill.summary) $('#summary').val(next.summary);
    if ($('#amount').val() === '' || $('#amount').val() === lastPrefill.amount) $('#amount').val(next.amount);

    lastPrefill = next;

    return latest !== undefined;
};

const resetBookEntryForm = async () => {
    removeValidationStatus('customer');
    removeValidationStatus('when');
    removeValidationStatus('amount');
    removeValidationStatus('summary');
    removeValidationStatus('whenTimeText');
    hideCustomerSuggestions();

    lastPrefill = { summary: '', amount: '' };
    $('#customerId').val('');
    $('#customer').val('');
    $('#when').val(defaultWhen);
    $('#amount').val('');
    $('#summary').val('');
    $('#customer').focus();
    await setDefaultTime();
};

const getBookEntryFormValues = () => {
    var customerId = $('#customerId').val().trim();
    var when = $('#when').val();
    var whenTime = normaliseTime($('#whenTimeText').val());
    var amount = $('#amount').val().trim();
    var summary = $('#summary').val().trim();

    updateValidationIndicator('customer', customerId.length > 0);
    validate('when', hasValue);
    validate('summary', hasValue);
    validate('amount', hasValidMoneyValue);
    validate('whenTimeText', hasValidTime);

    var valid = customerId.length > 0 && when.length > 0 && whenTime !== null && moneyRegEx.test(amount) && summary.length > 0;

    if (!valid) return null;

    return {
        customerId: parseInt(customerId),
        when: new Date(when + 'T' + whenTime),
        summary: summary,
        amount: parseFloat(amount)
    };
};

const addNewBookEntry = async addAnother => {
    var bookEntry = getBookEntryFormValues();

    if (bookEntry === null) return;

    bookEntry.id = await addBookEntry(bookEntry);

    if (addAnother) {
        $('#bookEntryAdded').text('Added: ' + allCustomersDictionary[bookEntry.customerId].friendly + ' - £' + bookEntry.amount.toFixed(2) + ' on ' + getFormattedDate(bookEntry.when)).show();
        await resetBookEntryForm();
        return;
    }

    $('#bookEntry').hide();
    scrollToTop();
    populateBookEntries([ bookEntry ], true);
};

const createBookEntry = () => {

    addValidation('when', hasValue);
    addValidation('summary', hasValue);
    addValidation('amount', hasValidMoneyValue);
    addValidation('whenTimeText', hasValidTime);

    $('#whenTime').change(() => {
        $('#whenTimeText').val($('#whenTime').val());
        validate('whenTimeText', hasValidTime);
    });

    $('#whenTimeText').on('input', () => {
        const time = normaliseTime($('#whenTimeText').val());
        $('#whenTime').val(time);
    });

    $('#whenTimeText').blur(() => {
        const time = normaliseTime($('#whenTimeText').val());
        if (time !== null) {
            setWhenTime(time);
        }
    });

    const createBookEntryModalScreen = () => {
        editingBookEntry = false;
        $('#createBookEntry').show();
        $('#createBookEntryAndNext').show();
        $('#bookEntryAdded').hide();
        $('#updateBookEntry').hide();
        $('#bookEntries').hide();
        $('#createBookEntryError').hide();
        $('#customerDetails').hide();
        $('#customers').hide();
        $('#bookEntry').show();

        resetBookEntryForm();
    }

    $('#createBookEntryModal').click(createBookEntryModalScreen);
    $('#createBookEntryModal2').click(createBookEntryModalScreen);

    // customer search
    $('#customer').on('input', () => {
        $('#customerId').val('');
        removeValidationStatus('customer');
        highlightedSuggestion = 0;
        renderCustomerSuggestions();
    });

    $('#customer').on('keydown', e => {
        if (customerSuggestions.length === 0) return;

        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            highlightedSuggestion = (highlightedSuggestion + step + customerSuggestions.length) % customerSuggestions.length;
            renderCustomerSuggestions();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            chooseCustomerSuggestion(highlightedSuggestion);
        } else if (e.key === 'Escape') {
            hideCustomerSuggestions();
        }
    });

    // mousedown rather than click so the input doesn't lose focus and hide the list first
    $('#customerSuggestions').on('mousedown', 'a', e => {
        e.preventDefault();
        chooseCustomerSuggestion(parseInt($(e.currentTarget).data('index')));
    });

    $('#customer').blur(() => {
        hideCustomerSuggestions();
        if ($('#customer').val().trim().length > 0) {
            updateValidationIndicator('customer', $('#customerId').val().length > 0);
        }
    });

    // quick overwrite of prefilled values when tabbing between fields
    $('#summary, #amount').on('focus', e => e.target.select());

    // a new date on a new entry starts the day again at 09:00
    $('#when').change(() => {
        if (!editingBookEntry) setWhenTime('09:00');
    });

    // Enter saves: Add & Next when adding, Update when editing
    $('#when, #whenTimeText, #summary, #amount').on('keydown', e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        $('#whenTimeText').blur();

        if (editingBookEntry) {
            $('#updateBookEntry').click();
        } else {
            addNewBookEntry(true);
        }
    });

    $('#createBookEntryAndNext').click(() => addNewBookEntry(true));
    $('#createBookEntry').click(() => addNewBookEntry(false));
}

const editBookEntry = async id => {
    bookEntry = await getBookEntryById(id);
    editingBookEntry = true;
    hideCustomerSuggestions();
    $('#bookEntries').hide();
    $('#createBookEntryError').hide();
    $('#customerDetails').hide();
    $('#bookEntry').show();
    $('#createBookEntry').hide();
    $('#createBookEntryAndNext').hide();
    $('#bookEntryAdded').hide();
    $('#customers').hide();
    $('#updateBookEntry').show();

    $('#customerId').val(bookEntry.customerId);
    $('#customer').val(getFriendlyCustomerInformation(allCustomersDictionary[bookEntry.customerId]));
    $('#when').val(getWhen(bookEntry.when));
    $('#amount').val(bookEntry.amount.toFixed(2));
    $('#summary').val(bookEntry.summary);

    // local time rather than UTC, otherwise entries shift an hour during British Summer Time
    setWhenTime(String(bookEntry.when.getHours()).padStart(2, '0') + ':' + String(bookEntry.when.getMinutes()).padStart(2, '0'));

    removeValidationStatus('customer');
    removeValidationStatus('when');
    removeValidationStatus('amount');
    removeValidationStatus('summary');
    removeValidationStatus('whenTimeText');

    $('#when').focus();
};

const updateBookEntry = () => {
    $('#updateBookEntry').click(async () => {
        var values = getBookEntryFormValues();

        if (values === null) return;

        bookEntry.customerId = values.customerId;
        bookEntry.when = values.when;
        bookEntry.summary = values.summary;
        bookEntry.amount = values.amount;

        await updateBookEntryRecord(bookEntry);
        $('#bookEntry').hide();
        scrollToTop();
        populateBookEntries([ bookEntry ], true);
    });
};

const findCustomer2 = () => {
    updateQueryString();
    $('#customersBody').empty();

    var filter = $('#customerFilter').val().trim().toLowerCase();

    if (filter.length === 0) {
        return;
    }

    var html = '';

    var customers = allCustomers.filter(function(item) {return item.full.indexOf(filter) !== -1; });

    customers.forEach(function(customer) {
        html += getCustomerRow(customer);
    });

    $('#customersBody').append(html);
};

const removeValidationStatus = id => {
    $('#' + id + 'Container').removeClass('has-success')
    $('#' + id + 'Container').removeClass('has-danger')
};

const setBookEntryCustomer = async customer => {
    $('#bookEntry').show();

    $('#customerId').val(customer.id);
    $('#customer').val(getFriendlyCustomerInformation(customer));
    removeValidationStatus('customer');
    $('#customerContainer').addClass('has-success')
    $('#createBookEntryError').hide();
    miles = customer.miles;

    const prefilled = !editingBookEntry && await prefillFromLatestEntry(customer.id);

    // prefilled from their last entry: usually only the date needs changing, so go there.
    // otherwise jump to summary with its text selected, ready to type
    if (prefilled) {
        $('#when').focus();
    } else {
        $('#summary').focus().select();
    }
};

const createExpense = () => {

    addValidation('expenseWhen', hasValue);
    addValidation('expenseSupplier', hasValue);
    addValidation('expenseSummary', hasValue);
    addValidation('expenseAmount', hasValidMoneyValue);
    addValidation('expenseMiles', hasValidMilesValue);

    $('#createExpenseModal').click(function() {
        populateSupplierSuggestions();
        $('#createBookEntry').show();
        $('#updateBookEntry').hide();
        $('#bookEntries').hide();
        $('#createBookEntryError').hide();
        $('#createExpenseError').hide();
        $('#customerDetails').hide();
        $('#customers').hide();
        $('#bookEntry').hide();
        $('#createExpense').show();
        $('#updateExpense').hide();
        $('#expenses').hide();

        $('#expense').show();

        $('#expenseWhen').val(getWhen(new Date()));
        $('#expenseSupplier').val('');
        $('#expenseAmount').val('');
        $('#expenseSummary').val('');
        $('#expenseMiles').val('0');

        $('#expenseWhen').focus();

        removeValidationStatus('expenseWhen');
        removeValidationStatus('expenseSupplier');
        removeValidationStatus('expenseSummary');
        removeValidationStatus('expenseAmount');
        removeValidationStatus('expenseMiles');
    });

    $('#createExpense').click(async () => {
        var when = $('#expenseWhen').val();
        var amount = $('#expenseAmount').val().trim();
        var supplier = $('#expenseSupplier').val().trim();
        var summary = $('#expenseSummary').val().trim();
        var miles = $('#expenseMiles').val().trim();

        validate('expenseWhen', hasValue);
        validate('expenseSupplier', hasValue);
        validate('expenseSummary', hasValue);
        validate('expenseAmount', hasValidMoneyValue);
        validate('expenseMiles', hasValidMilesValue);

        var valid = when.length > 0 && supplier.length > 0 && summary.length > 0 && moneyRegEx.test(amount) && milesRegEx.test(miles);

        if (!valid) return;

        if (miles === undefined || miles === null)
            miles = 0;

        var expense = {
            when: new Date(when + 'T09:00'),
            supplier: supplier,
            summary: summary,
            amount: parseFloat(amount),
            miles: parseFloat(miles)
        };

        await addExpense(expense);
        expenses();
    });
};

// suppliers from all past expenses, most recently used first, one per name ignoring case
const populateSupplierSuggestions = async () => {
    const seen = new Set();
    let html = '';

    (await getAllExpenses(true)).forEach(e => {
        const supplier = e.supplier.trim();
        const key = supplier.toLowerCase();

        if (key.length > 0 && !seen.has(key)) {
            seen.add(key);
            html += '<option value="' + escapeHtml(supplier) + '">';
        }
    });

    $('#supplierSuggestions').html(html);
};

const editExpense = async id => {
    populateSupplierSuggestions();
    expense = await getExpenseById(id);
    $('#bookEntries').hide();
    $('#createExpenseError').hide();
    $('#customerDetails').hide();
    $('#expense').show();
    $('#createBookEntry').hide();
    $('#customers').hide();
    $('#expenses').hide();
    $('#createExpense').hide();
    $('#updateExpense').show();

    $('#expenseWhen').val(getWhen(expense.when));
    $('#expenseAmount').val(expense.amount.toFixed(2));
    $('#expenseSummary').val(expense.summary);
    $('#expenseSupplier').val(expense.supplier);
    $('#expenseMiles').val(expense.miles);

    removeValidationStatus('expenseWhen');
    removeValidationStatus('expenseSupplier');
    removeValidationStatus('expenseSummary');
    removeValidationStatus('expenseAmount');
    removeValidationStatus('expenseMiles');

    $('#expenseWhen').focus();
};

const updateExpense = () => {
    $('#updateExpense').click(async () => {
        var when = $('#expenseWhen').val();
        var amount = $('#expenseAmount').val().trim();
        var supplier = $('#expenseSupplier').val().trim();
        var summary = $('#expenseSummary').val().trim();
        var miles = $('#expenseMiles').val().trim();

        validate('expenseWhen', hasValue);
        validate('expenseSupplier', hasValue);
        validate('expenseSummary', hasValue);
        validate('expenseAmount', hasValidMoneyValue);
        validate('expenseMiles', hasValidMilesValue);

        var valid = when.length > 0 && supplier.length > 0 && summary.length > 0 && moneyRegEx.test(amount) && milesRegEx.test(miles);

        if (!valid) return;

        if (miles === undefined || miles === null)
            miles = 0;

        expense.when = new Date(when + 'T09:00'),
        expense.supplier = supplier;
        expense.summary = summary;
        expense.amount = parseFloat(amount);
        expense.miles = parseFloat(miles);

        await updateExpenseRecord(expense);
        expenses();
    });
};

const createSettings = () => {
    addValidation('reminderDurationInDays', hasValidInteger);
    addValidation('numberOfMonthsToShow', hasValidInteger);
    addValidation('costPerMile', hasValidMoneyValue);
    addValidation('email', hasValidEmail);
    addValidation('emailcopy', hasValidEmail);
};

const editSettings = id => {
    $('#bookEntries').hide();
    $('#createExpenseError').hide();
    $('#customerDetails').hide();
    $('#expense').hide();
    $('#createBookEntry').hide();
    $('#customers').hide();
    $('#expenses').hide();
    $('#findBookEntries').hide();

    $('#settings').show();

    var durationInDays = 30;
    var numberOfMonthsToShow = 3;
    var costPerMile = defaultCostPerMile;
    var email = '';
    var emailcopy = '';

    if (setting.durationInDays !== undefined && setting.durationInDays !== null) {
        durationInDays = setting.durationInDays;
    }
        
    if (setting.numberOfMonthsToShow !== undefined && setting.numberOfMonthsToShow !== null) {
        numberOfMonthsToShow = setting.numberOfMonthsToShow;
    }

    if (setting.costPerMile !== undefined && setting.costPerMile !== null) {
        costPerMile = setting.costPerMile;
    }

    if (setting.email !== undefined && setting.email !== null) {
        email = setting.email;
    }

    if (setting.emailcopy !== undefined && setting.emailcopy !== null) {
        emailcopy = setting.emailcopy;
    }
        
    $('#reminderDurationInDays').val(durationInDays.toString());
    $('#numberOfMonthsToShow').val(numberOfMonthsToShow);
    $('#costPerMile').val(costPerMile);
    $('#email').val(email);
    $('#emailcopy').val(emailcopy);

    removeValidationStatus('reminderDurationInDays');
    removeValidationStatus('numberOfMonthsToShow');
    removeValidationStatus('costPerMile');
    removeValidationStatus('email');
    removeValidationStatus('emailcopy');

    $('#reminderDurationInDays').focus();
};

const updateSettings = () => {
    $('#updateSettings').click(async () => {
        var durationInDays = $('#reminderDurationInDays').val().trim();
        var numberOfMonthsToShow = $('#numberOfMonthsToShow').val().trim();
        var costPerMile = $('#costPerMile').val().trim();
        var email = $('#email').val().trim();
        var emailcopy = $('#emailcopy').val().trim();

        validate('reminderDurationInDays', hasValidInteger);
        validate('numberOfMonthsToShow', hasValidInteger);
        validate('costPerMile', hasValidMoneyValue);
        validate('email', hasValidEmail);
        validate('emailcopy', hasValidEmail);

        var valid = intRegEx.test(durationInDays) && 
            intRegEx.test(numberOfMonthsToShow) && 
            moneyRegEx.test(costPerMile) && 
            (email.length === 0 || emailRegEx.test(email)) &&
            (emailcopy.length === 0 || emailRegEx.test(emailcopy));

        if (!valid) return;

        setting.durationInDays = parseInt(durationInDays);
        setting.numberOfMonthsToShow = parseInt(numberOfMonthsToShow);
        setting.costPerMile = parseFloat(costPerMile);
        setting.email = email;
        setting.emailcopy = emailcopy;

        await updateSettingRecord(setting);

        history.replaceState(null, '', location.pathname);
        location.reload();
    });
};

const getFormattedDate = date => {
    var year = date.getFullYear();

    var month = (1 + date.getMonth()).toString();
    month = month.length > 1 ? month : '0' + month;

    var day = date.getDate().toString();
    day = day.length > 1 ? day : '0' + day;

    var hour = date.getHours().toString();
    hour = hour.length > 1 ? hour : '0' + hour
    
    var minute = date.getMinutes().toString();
    minute = minute.length > 1 ? minute : '0' + minute;
    
    return day + '/' + month + '/' + year + ' ' + hour + ':' + minute;
};

const deleteBookEntry = async id => {
    if (deletingBookEntry) return;

    var result = confirm('Are you sure?');

    if (!result) return;

    deletingBookEntry = true;
    
    await deleteDbRecord('bookEntry', id);

    populateBookEntries();
    deletingBookEntry = false;
};

const deleteExpense = async id => {
    if (deletingExpense) return;

    var result = confirm('Are you sure?');

    if (!result) return;

    deletingExpense = true;

    await deleteDbRecord('expenses', id);

    expenses();
    deletingExpense = false;
}

const getDataUsingDateFilters = async (store, ignoreDates, successCallback) => {
    return new Promise((resolve, reject) => {
        var index = store.index('when');
        var request;

        if (ignoreDates) {
            request = index.openCursor(null, ['prev']);
        } else {
            var dataFilters = getFromAndToDate();
            request = index.openCursor(IDBKeyRange.bound(dataFilters.fromDate, dataFilters.toDate), ['prev']);
        }

        request.onsuccess = processDbCursor(request, resolve);

        request.onerror = e => {
            reject(e);
        };
    });
};

const getAllBookEntries = async ignoreDates => {
    var bookEntriesTransaction = db.transaction("bookEntry", "readwrite");
    var bookEntriesStore = bookEntriesTransaction.objectStore('bookEntry');
    return await getDataUsingDateFilters(bookEntriesStore, ignoreDates);
};

const getAllSettings = async () => {
    return new Promise((resolve, reject) => {
        var settingsTransaction = db.transaction("settings", "readwrite");
        var settingsStore = settingsTransaction.objectStore('settings');
        var request = settingsStore.getAll();

        request.onsuccess = function() {
            resolve(request.result);
        };

        request.onerror = e => {
            reject(e);
        };
    });
};

const getFromAndToDate = () => {
    var fromDate = $('#fromDate').val() + 'T00:00:00';
    var toDate = $('#toDate').val() + 'T23:59:59';

    return {
        fromDate: new Date(fromDate),
        toDate: new Date(toDate)
    };
};

const getAllCustomers = async () => {
    return new Promise((resolve, reject) => {
        var customersTransaction = db.transaction("customer", "readwrite");
        var customersStore = customersTransaction.objectStore('customer');
        var index = customersStore.index('full');

        var request = index.openCursor(null, ['next']);
        
        request.onsuccess = processDbCursor(request, resolve);

        request.onerror = e => {
            reject(e);
        };
    });
};

const getAllExpenses = async ignoreDates => {
    var expensesTransaction = db.transaction("expenses", "readwrite");
    var expensesStore = expensesTransaction.objectStore('expenses');
    return await getDataUsingDateFilters(expensesStore, ignoreDates);
};

const getBookEntryById = async id => {
    return await getDbRecord('bookEntry', id);
};

const getCustomerById = async id => {
    return await getDbRecord('customer', id);
};

const getExpenseById = async id => {
    return await getDbRecord('expenses', id);
};

const getDateLabel = date => {
    return monthNames[date.getMonth()] + ' ' + date.getFullYear();
}

const toggleTable = tableId => {
    var visible = $('#' + tableId + ':visible').length > 0;
    
    var buttonText = $('#' + tableId + 'Button').text();

    if (visible) {
        $('#' + tableId).hide();
        buttonText = buttonText.substr(0, buttonText.length - 1) + '+';
    } else {
        $('#' + tableId).show();
        buttonText = buttonText.substr(0, buttonText.length - 1) + '-';
    }

    $('#' + tableId + 'Button').text(buttonText);
}

var currentGroupings;

const bookEntryDateFiltering = () => {
    const populateMonths = () => {
        $('#month').empty();
        let year = parseInt($('#year').val());
        let months = Object.keys(currentGroupings[year]);

        months.forEach(month => {
            $("#month").append(
                $('<option></option>').val(month).html(month)
            );
        });
    };

    const showRelevantBookEntries = () => {
        $('.book-entry-container').hide();
        let year = parseInt($('#year').val());
        let month = $('#month').val();
        $(`#${month}${year}`).show();
    };

    $('#year').blur(() => {
        populateMonths();
        showRelevantBookEntries();
    });

    $('#year').change(() => {
        populateMonths();
        showRelevantBookEntries();
        updateQueryString();
    });

    $('#month').blur(() => {
        showRelevantBookEntries();
    });

    $('#month').change(() => {
        showRelevantBookEntries();
        updateQueryString();
    });

    $('#entriesDisplay').change(() => {
        updateQueryString();
        findBookEntries();
    });
};

const bookEntriesTableHeader = '<table class="table"><thead><tr><th>Date</th><th>Customer</th><th>Amount</th><th>Miles</th><th>Summary of work</th><th>Delete</th></tr></thead><tbody>';

const getBookEntryRow = bookEntry => {
    var bookEntryCustomer = allCustomersDictionary[bookEntry.customerId];
    return '<tr class="selectableRow" onclick="javascript:editBookEntry(' + bookEntry.id + ');"><td>' + getFormattedDate(bookEntry.when) + '</td><td>' + escapeHtml(bookEntryCustomer.friendly) + '</td><td>£' + bookEntry.amount.toFixed(2) + '</td><td>' + bookEntryCustomer.miles.toFixed(2) + '</td><td>' + escapeHtml(bookEntry.summary) + '</td><td><button type="button" class="btn btn-primary" onclick="event.stopPropagation();deleteBookEntry(' + bookEntry.id  + ')">Delete</button></td></tr>';
};

const processBookEntries = (bookEntries, removeCollapseButton) => {
    var showAll = $('#entriesDisplay').val() === 'all' && !removeCollapseButton;
    var html = "";
    var total = 0;
    var totalMiles = 0;
    var totalMilesCost = 0;
    var totalEntries = 0;
    var groupings = {};

    if (bookEntries.length > 0) {
        $('#bookEntriesSummary').show();
    }

    bookEntries.forEach(bookEntry => {
        var year = bookEntry.when.getFullYear();
        var month = monthNames[bookEntry.when.getMonth()];

        if (groupings[year] === undefined) {
            groupings[year] = {};
        }

        if (groupings[year][month] === undefined) {
            groupings[year][month] = [];
        }

        groupings[year][month].push(bookEntry);
    });

    var expand = true;

    $("#year").empty();
    $("#month").empty();

    var addedMonths = false;
    var years = Object.keys(groupings);
    years.sort((a, b) => b - a);
    
    years.forEach(year => {

        $("#year").append(
            $('<option></option>').val(year).html(year)
        );
        
        reversedMonthNames.forEach(month => {
            if (groupings[year][month] === undefined) return;

            if (!addedMonths) {
                $("#month").append(
                    $('<option></option>').val(month).html(month)
                );      
            }

            var currentTotal = 0;
            var currentMiles = 0;
            var currentMilesCost = 0;

            groupings[year][month].forEach(bookEntry => {
                var bookEntryCustomer = allCustomersDictionary[bookEntry.customerId];
                var miles = bookEntryCustomer.miles;

                if (miles === undefined || miles === null)
                    miles = 0;

                total += bookEntry.amount;
                currentTotal += bookEntry.amount;
                totalMiles += miles;
                totalMilesCost += (miles * setting.costPerMile);
                totalEntries++;
                currentMiles += miles;
                currentMilesCost += (miles * setting.costPerMile);
            });

            if (showAll) return;

            var tableId = `${month}${year}`;
            var entries = groupings[year][month].length;

            if (!removeCollapseButton) {
                html += '<div id="' + tableId + '"' + (expand ? '' : ' style="display:none"') + ' class="form-group book-entry-container"><label>Income: £' + currentTotal.toFixed(2) + '</label><br /><label>Entries: ' + entries + '</label><br /><label>Miles: ' + currentMiles.toFixed(2) + '</label><br /><label>Miles cost: ' + currentMilesCost.toFixed(2) + '</label>';
            } else {
                $('#bookEntriesSummary').hide();
            }

            html += bookEntriesTableHeader;

            groupings[year][month].forEach(bookEntry => {
                html += getBookEntryRow(bookEntry);
            });

            html += '</tbody></table></div>';
            expand = false;
        });

        addedMonths = true;
    });

    $('#yearMonthFilters').toggle(!showAll);

    if (showAll) {
        html = '<div class="form-group">' + bookEntriesTableHeader;
        bookEntries.forEach(bookEntry => {
            html += getBookEntryRow(bookEntry);
        });
        html += '</tbody></table></div>';
    }

    currentGroupings = groupings;

    $('#bookEntriesBody').html(html)
    $('#bookEntries').show();
    $('#total').html(total.toFixed(2));
    $('#totalMiles').html(totalMiles.toFixed(2));
    $('#totalMilesCost').html(totalMilesCost.toFixed(2));
    $('#totalEntries').html(totalEntries);
    updateQueryString();
};

const populateBookEntries = async (providedBookEntries, removeCollapseButton) => {

    $('#findBookEntries').hide();
    $('#bookEntryFilter').val('');

    setCurrentView('entries');
    $('#bookEntry').hide();
    $('#customerDetails').hide();
    $('#customers').hide();
    $('#tools').hide();
    $('#charts').hide();
    $('#expenses').hide();
    $('#expense').hide();
    $('#settings').hide();
    $('#dateFiltering').show();
    $('#bookEntries').show();

    $('#bookEntriesSummary').hide();

    if (providedBookEntries !== undefined) {
        $('#bookEntriesSummary').hide();
        processBookEntries(providedBookEntries, removeCollapseButton);
        return;
    }

    try {
        let allBookEntries = await getAllBookEntries();
        processBookEntries(allBookEntries, removeCollapseButton);
    } catch (err) {
        $('.book-entry-container').hide();
    }
}

const download = async () => {
    let everything = confirm('Do you want to export everything?');
    let bookEntries = await getAllBookEntries(everything);
    let customers = await getAllCustomers();
    let expenses = await getAllExpenses(everything);
    let settings = await getAllSettings();

    // set before exporting so an import restores the date of this backup
    var setting = settings[0];
    setting.downloaded = new Date();

    let data = {
        bookEntries: bookEntries,
        customers: customers,
        expenses: expenses,
        settings: settings
    };

    var name = getFormattedDate(new Date());
    name = name.replace(' ', '_');
    name = name.replace(':', '-');
    name = name.replace(/\//g, '-');
    var fileName = 'book-entries-' + name + '.json';
    var zipFileName = 'book-entries-' + name + '.zip';

    var zip = new JSZip();
    zip.file(fileName, JSON.stringify(data));

    var content = await zip.generateAsync({type:"blob", compression: "DEFLATE"});

    // see FileSaver.js
    saveAs(content, zipFileName);

    await updateSettingRecord(setting);

    if (setting.email !== undefined && setting.email !== null && setting.email.length > 0) {
        setTimeout(function() {
            var url = 'mailto:' + setting.email + '?subject=Book%20Keeping&body=Please%20attach%20the%20exported%20book%20keeping%20data from' + zipFileName;
            
            if (setting.emailcopy !== undefined && setting.emailcopy !== null && setting.emailcopy.length > 0) {
                url += '&cc=' + setting.emailcopy;
            }

            window.location.href = url;
        }, 2000);
    }
};

const downloadCsv = async () => {
    let everything = confirm('Do you want to export everything?');
    let bookEntries = await getAllBookEntries(everything);
    let expenses = await getAllExpenses(everything);
    allCustomers = await getAllCustomers();
    buildCustomersDictionary(allCustomers);

    var name = getFormattedDate(new Date());
    name = name.replace(' ', '_');
    name = name.replace(':', '-');
    name = name.replace(/\//g, '-');
    var bookEntriesFileName = 'book-entries-' + name + '.csv';
    var expensesFileName = 'expenses-' + name + '.csv';
    var zipFileName = 'book-keeping-' + name + '.zip';

    var zip = new JSZip();

    var csvContent = 'When,Customer,Summary,Amount,Miles\r\n';

    bookEntries.forEach(bookEntry => {
        let customer = allCustomersDictionary[bookEntry.customerId];
        let customerInfo = getFriendlyCustomerInformation(customer).replace(/\"/g, '""');
        let summary = bookEntry.summary.replace(/\"/g, '""');
        csvContent += '"' + getFormattedDate(bookEntry.when) + '","' + customerInfo + '","' + summary + '",' + bookEntry.amount.toFixed(2) + ',' + customer.miles.toFixed(2) + '\r\n';
    });

    zip.file(bookEntriesFileName, csvContent);

    csvContent = 'When,Supplier,Summary,Amount,Miles\r\n';

    expenses.forEach(expense => {
        let supplier = expense.supplier.replace(/\"/g, '""');
        let summary = expense.summary.replace(/\"/g, '""');
        csvContent += '"' + getFormattedDate(expense.when) + '","' + supplier + '","' + summary + '",' + expense.amount.toFixed(2) + ',' + expense.miles.toFixed(2) + '\r\n';
    });

    zip.file(expensesFileName, csvContent);

    var content = await zip.generateAsync({type:"blob", compression: "DEFLATE"});

    // see FileSaver.js
    saveAs(content, zipFileName);
};

const updateProgress = progressMade => {
    $('#progress .progress-bar').html(progressMade + '%');
    $('#progress .progress-bar').css('width', progressMade + '%');
    $('#progress .progress-bar').attr('aria-valuenow', progressMade.toString());
};

// Replaces all data in a single transaction, so if anything fails nothing is changed.
// Settings are only replaced when the file contains them (older exports don't).
const importData = state => new Promise((resolve, reject) => {
    const hasSettings = Array.isArray(state.settings) && state.settings.length > 0;
    const records = {
        customer: state.customers,
        bookEntry: state.bookEntries,
        expenses: state.expenses
    };

    if (hasSettings) {
        records.settings = state.settings;
    }

    const storeNames = Object.keys(records);
    const recordsToImport = storeNames.reduce((count, name) => count + records[name].length, 0);
    let recordsImported = 0;

    const transaction = db.transaction(storeNames, 'readwrite');
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);

    storeNames.forEach(name => {
        const store = transaction.objectStore(name);
        store.clear();

        records[name].forEach(record => {
            store.add(record).onsuccess = () => {
                recordsImported++;
                updateProgress(Math.min(99, Math.max(2, Math.floor((recordsImported / recordsToImport) * 100))));
            };
        });
    });
});

const parseImportFile = json => {
    const state = JSON.parse(json);

    if (!Array.isArray(state.customers) || !Array.isArray(state.bookEntries) || !Array.isArray(state.expenses)) {
        throw new Error('This file is not a book keeping export.');
    }

    state.bookEntries.forEach(bookEntry => {
        bookEntry.when = new Date(bookEntry.when);
        delete bookEntry.customer;
        delete bookEntry.miles;
    });

    state.expenses.forEach(expense => {
        expense.when = new Date(expense.when);
    });

    (state.settings || []).forEach(setting => {
        if (setting.downloaded) {
            setting.downloaded = new Date(setting.downloaded);
        }
    });

    return state;
};

const openFile = event => {
    updateProgress(1);

    $('#progress').show();

    var input = event.target;

    var reader = new FileReader();
    reader.onload = async () => {
        try {
            const content = await JSZip.loadAsync(reader.result);
            const keys = Object.keys(content.files);

            if (keys.length === 0) {
                throw new Error('The zip file is empty.');
            }

            const state = parseImportFile(await content.files[keys[0]].async('text'));
            updateProgress(2);

            await importData(state);

            setting = (await getAllSettings())[0];
            allCustomers = await getAllCustomers();
            buildCustomersDictionary(allCustomers);

            $('#progress').hide();
            $("#importForm").get(0).reset();
            populateBookEntries();
        } catch (err) {
            $('#progress').hide();
            $("#importForm").get(0).reset();
            alert('Import failed, your existing data has not been changed.\n\n' + (err && err.message ? err.message : err));
        }
    };

    reader.readAsArrayBuffer(input.files[0]);
};

const initialiseSettings = async () => {
    let settings = await getAllSettings();
        
    if (settings.length === 0) {
        setting = { 
            durationInDays: 30,
            numberOfMonthsToShow: 3,
            costPerMile: defaultCostPerMile
        };
        await addSetting(setting);
    } else {
        setting = settings[0];
        
        if (setting.durationInDays === undefined || setting.durationInDays === null) {
            setting.durationInDays = 30;
        }

        if (setting.numberOfMonthsToShow === undefined || setting.numberOfMonthsToShow === null) {
            setting.numberOfMonthsToShow = 3;
        }

        if (setting.costPerMile === undefined || setting.costPerMile === null) {
            setting.costPerMile = defaultCostPerMile;
        }

        await updateSettingRecord(setting);
    }
};

const promptForDownload = () => {
    if (!setting.downloaded) {
        alert('You have never backed up data.  Please back up and email to yourself!');
        return;
    }

    var differenceInTime = Math.abs(new Date() - setting.downloaded);
    var days = Math.ceil(differenceInTime / (1000 * 60 * 60 * 24));
    
    if (days >= setting.durationInDays) {
        alert('You have not backed up data for over ' + setting.durationInDays + ' days.  Please back up and email to yourself!');
    }
}

const findBookEntries = async () => {
    let allBookEntries = await getAllBookEntries();

    let val = $('#bookEntryFilter').val().trim().toLowerCase();

    let filteredBookEntries = allBookEntries;

    if (val.length > 0) {
        filteredBookEntries = allBookEntries.filter((entry) => allCustomersDictionary[entry.customerId].full.indexOf(val) !== -1);    
    }

    processBookEntries(filteredBookEntries, false);
};

const searchBookEntries = () => {
    $('#searchBookEntries').click(() => {
        $('#findBookEntries').toggle();
        $('#bookEntryFilter').val('');
        findBookEntries();

        if ($('#findBookEntries').is(':visible')) {
            $('#bookEntryFilter').focus();
        }
    });

    var timeout;
    $('#bookEntryFilter').on('keyup input', function() {
        clearTimeout(timeout);
        timeout = setTimeout(findBookEntries, 100);
    });

};

// Asks the browser not to clear the data on its own (e.g. when disk space is low, or Safari after 7 days
// without a visit). It only changes how the browser treats the existing database - no data is moved or changed.
const requestPersistentStorage = async () => {
    if (!navigator.storage || !navigator.storage.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
};

const showStorageStatus = async () => {
    let persisted = false;

    try {
        persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
    } catch (err) {
        persisted = false;
    }

    $('#storageStatus').text(persisted
        ? 'Storage: persistent - the browser will not clear this data on its own.'
        : 'Storage: not persistent - the browser may clear this data if disk space runs low. Keep exporting backups.');
};

const initialise = () => {
    google.charts.load('current', {packages: ['corechart', 'line']});

    openRequest = indexedDB.open('BookKeeping', 4);
    
    openRequest.onupgradeneeded = function(event) {
        db = openRequest.result;
        var transaction = event.target.transaction;

        if (!db.objectStoreNames.contains('customer')) {
            var store = db.createObjectStore('customer', { keyPath: 'id', autoIncrement: true });
            store.createIndex('full', ['full'], { unique:false });
        }

        if (!db.objectStoreNames.contains('bookEntry'))
            db.createObjectStore('bookEntry', { keyPath: 'id', autoIncrement: true });

        var bookEntryStore = transaction.objectStore('bookEntry');    
        
        if (bookEntryStore.indexNames.contains('when')) {
            bookEntryStore.deleteIndex('when');
        }

        if (!bookEntryStore.indexNames.contains('when')) {
            bookEntryStore.createIndex('when', 'when', { unique:false });
        }

        if (db.objectStoreNames.contains('expenses')) {
            var store = transaction.objectStore('expenses');
            if (store.indexNames.contains('when')) {
                store.deleteIndex('when');
            }
            store.createIndex('when', 'when', { unique:false });
        }

        if (!db.objectStoreNames.contains('expenses')) {
            var store = db.createObjectStore('expenses', { keyPath: 'id', autoIncrement: true });
            store.createIndex('when', 'when', { unique:false });
        }

        if (!db.objectStoreNames.contains('settings')) {
            var store = db.createObjectStore('settings', { keyPath: 'id', autoIncrement: true });
        }
    };

    openRequest.onsuccess = async () => {
        db = openRequest.result;

        await initialiseSettings();

        // don't hold up loading the app, and never let this stop it working
        requestPersistentStorage().catch(() => false);

        const params = new URLSearchParams(location.search);
        initialiseDateFilters(params);

        if (params.get('display') === 'all') {
            $('#entriesDisplay').val('all');
        }

        createCustomer();
        createBookEntry();
        updateBookEntry();
        updateCustomer();
        createExpense();
        updateExpense();
        createSettings();
        updateSettings();
        dateFilters();
        searchBookEntries();
        bookEntryDateFiltering();

        $('#downloadButton').click(function() {
            download();
        });

        $('#downloadAsCsvButton').click(function() {
            downloadCsv();
        });


        var timeout;
        $('#customerFilter').on('keyup input', function() {
            clearTimeout(timeout);
            timeout = setTimeout(findCustomer2, 100);
        });

        allCustomers = await getAllCustomers();
        buildCustomersDictionary(allCustomers);
        showInitialView(params);
        promptForDownload();
    };
};

const getFriendlyCustomerInformation = customer => customer.name + ', ' + customer.addressLine1 + ', ' + customer.town;

const buildCustomersDictionary = customers => {
    allCustomersDictionary = {};
    customers.forEach(cust => {
        cust.friendly = getFriendlyCustomerInformation(cust);
        allCustomersDictionary[cust.id] = cust;
    });
};

const customers = async () => {
    $('#customerFilter').val('');
    setCurrentView('customers');
    $('#bookEntry').hide();
    $('#customerDetails').hide();
    $('#bookEntries').hide();
    $('#tools').hide();
    $('#charts').hide();
    $('#expenses').hide();
    $('#dateFiltering').hide();
    $('#expense').hide();
    $('#settings').hide();
    $('#findBookEntries').hide();
    $('#customers').show();

    $('#customersBody').empty();

    allCustomers = await getAllCustomers();
    buildCustomersDictionary(allCustomers);

    var html = '';

    allCustomers.forEach(function(customer) {
        html += getCustomerRow(customer);
    });

    $('#customersBody').append(html);
};

const getCustomerRow = customer => '<tr class="selectableRow" onclick="javascript:editCustomer(' + customer.id + ');"><td>' + escapeHtml(customer.name) + '</td><td>' + escapeHtml(customer.addressLine1) + '</td><td>' + escapeHtml(customer.town) + '</td><td>' + escapeHtml(customer.postcode) + '</td><td>' + customer.miles + '</td></tr>';

const expenses = async () => {
    setCurrentView('expenses');
    $('#bookEntry').hide();
    $('#customerDetails').hide();
    $('#bookEntries').hide();
    $('#tools').hide();
    $('#charts').hide();
    $('#expense').hide();
    $('#dateFiltering').show();
    $('#customers').hide();
    $('#settings').hide();
    $('#findBookEntries').hide();

    $('#expenses').show();

    $('#expensesBody').empty();

    var total = 0;
    var totalMiles = 0;
    var totalMilesCost = 0;

    try {
        let expenses = await getAllExpenses();
        var html = '';

        expenses.forEach(function(expense) {
            total += expense.amount;
            totalMiles += expense.miles;
            totalMilesCost += (expense.miles * setting.costPerMile);
            html += '<tr class="selectableRow" onclick="javascript:editExpense(' + expense.id + ');"><td>' + getWhen(expense.when, true) + '</td><td>' + escapeHtml(expense.supplier) + '</td><td>' + escapeHtml(expense.summary) + '</td><td>' + expense.amount.toFixed(2) + '</td><td>' + expense.miles.toFixed(2) + '</td><td><button type="button" class="btn btn-primary" onclick="event.stopPropagation();deleteExpense(' + expense.id  + ')">Delete</button></td></tr>';
        });

        $('#totalExpenses').html(total.toFixed(2));
        $('#totalExpenseMiles').html(totalMiles.toFixed(2));
        $('#totalExpenseMilesCost').html(totalMilesCost.toFixed(2));

        $('#expensesBody').append(html);
        $('#expensesInfo').show();
    } catch (err) {
        $('#expensesInfo').hide();
    }
};

const showSettings = async () => {
    setCurrentView('settings');
    $('#bookEntry').hide();
    $('#customerDetails').hide();
    $('#bookEntries').hide();
    $('#tools').hide();
    $('#charts').hide();
    $('#expense').hide();
    $('#dateFiltering').hide();
    $('#customers').hide();
    $('#expenses').hide();
    $('#progress').hide();
    $('#findBookEntries').hide();

    $('#settings').show();

    let allSettings = await getAllSettings();
    setting = allSettings[0];

    editSettings();
    showStorageStatus();
};

const tools = () => {
    setCurrentView('tools');
    $('#tools').show();
    $('#bookEntries').hide();
    $('#bookEntry').hide();
    $('#createCustomerError').hide();
    $('#expenses').hide();
    $('#expense').hide();
    $('#customers').hide();
    $('#customerDetails').hide();
    $('#dateFiltering').show();
    $('#settings').hide();
    $('#charts').hide();
    $('#findBookEntries').hide();
};

const collapseDropDownMenu = () => {
    $('#dropDownMenu').removeClass('in');
};

const getChartData = async () => {
    let bookEntries = await getAllBookEntries();
    var groupings = {};

    if (bookEntries.length === 0) {
        return [];
    }

    bookEntries.forEach(bookEntry => {
        var year = bookEntry.when.getFullYear();
        var month = monthNames[bookEntry.when.getMonth()];

        if (groupings[year] === undefined) {
            groupings[year] = {};
        }

        if (groupings[year][month] === undefined) {
            groupings[year][month] = [];
        }

        groupings[year][month].push(bookEntry);
    });

    let chartData = [];

    let years = Object.keys(groupings);
    
    years.forEach(year => {
        
        monthNames.forEach(month => {
            if (groupings[year][month] === undefined) {
                chartData.push([`${month} ${year}`, 0]);
                return;
            }

            let amount = 0;
            
            groupings[year][month].forEach(bookEntry => {
                amount += bookEntry.amount;
            });

            chartData.push([`${month} ${year}`, amount]);
        });
    });

    return chartData;
};

const charts = async () => {
    $('#chartData').empty();

    setCurrentView('charts');
    $('#tools').hide();
    $('#bookEntries').hide();
    $('#bookEntry').hide();
    $('#createCustomerError').hide();
    $('#expenses').hide();
    $('#expense').hide();
    $('#customers').hide();
    $('#customerDetails').hide();
    $('#dateFiltering').show();
    $('#settings').hide();
    $('#findBookEntries').hide();

    var data = new google.visualization.DataTable();
    data.addColumn('string', 'X');
    data.addColumn('number', 'Income');

    let chartData = await getChartData();

    data.addRows(chartData);

    var options = {
        pointSize: 4,
        hAxis: {
            title: 'When',
            slantedText: true,
            slantedTextAngle: 90,
        },
        vAxis: {
            title: 'Income'
        }
    };

    $('#charts').show();
    var chart = new google.visualization.LineChart(document.getElementById('chartData'));
    chart.draw(data, options);
};
