import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  FileSpreadsheet,
  Filter,
  Loader2,
  Download,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';
import passService from '../../../Api-Services/passService';
import useScrollLock from '../../../hooks/useScrollLock';
import { exportToExcel } from '../../../utils/excelExport';

const BASE_EXCEL_COLUMNS = [
  { key: 'sequenceNumber', header: 'Seq #', minWidth: 8, maxWidth: 12 },
  { key: 'passNumber', header: 'Pass Number', minWidth: 20, maxWidth: 30 },
  { key: 'uniqueCode', header: 'Unique Code', minWidth: 12, maxWidth: 18 },
  { key: 'id', header: 'Pass ID', minWidth: 20, maxWidth: 38 },
  { key: 'eventCode', header: 'Event Code', minWidth: 12, maxWidth: 18 },
  { key: 'eventName', header: 'Event Name', minWidth: 20, maxWidth: 36 },
  { key: 'categoryName', header: 'Category Name', minWidth: 14, maxWidth: 26 },
  { key: 'categoryCode', header: 'Category Code', minWidth: 14, maxWidth: 22 },
  { key: 'status', header: 'Pass Status', minWidth: 12, maxWidth: 18 },
  { key: 'activationMode', header: 'Activation Mode', minWidth: 16, maxWidth: 24 },
  { key: 'qrRequired', header: 'QR Required', minWidth: 12, maxWidth: 14 },
  { key: 'generatedAt', header: 'Generated At', minWidth: 20, maxWidth: 26 },
  { key: 'activatedAt', header: 'Activated At', minWidth: 20, maxWidth: 26 },
  { key: 'attendeeName', header: 'Attendee Name', minWidth: 20, maxWidth: 36 },
  { key: 'attendeeEmail', header: 'Attendee Email', minWidth: 24, maxWidth: 40 },
  { key: 'attendeeMobileNumber', header: 'Mobile Number', minWidth: 15, maxWidth: 20 },
  { key: 'attendeeOrganization', header: 'Organization', minWidth: 18, maxWidth: 36 },
  { key: 'attendeeDesignation', header: 'Designation', minWidth: 16, maxWidth: 30 },
  { key: 'attendeeCollege', header: 'College', minWidth: 18, maxWidth: 36 },
  { key: 'attendeeCourse', header: 'Course', minWidth: 16, maxWidth: 30 },
  { key: 'attendeeYearSemester', header: 'Year / Semester', minWidth: 14, maxWidth: 22 },
  { key: 'attendeeStudentId', header: 'Student ID', minWidth: 14, maxWidth: 24 },
  { key: 'allottedTo', header: 'Allotted To', minWidth: 16, maxWidth: 30 },
  { key: 'checkInStatus', header: 'Check-In Status', minWidth: 16, maxWidth: 20 },
  { key: 'checkInCount', header: 'Check-In Count', minWidth: 14, maxWidth: 16 },
  { key: 'lastCheckedInAt', header: 'Last Checked In', minWidth: 20, maxWidth: 26 },
  { key: 'goodiesProvided', header: 'Goodies Provided', minWidth: 16, maxWidth: 18 },
  { key: 'goodiesProvidedAt', header: 'Goodies Provided At', minWidth: 20, maxWidth: 26 },
  { key: 'goodiesProvidedByName', header: 'Goodies Provided By', minWidth: 18, maxWidth: 30 },
  { key: 'validDays', header: 'Valid Days', minWidth: 20, maxWidth: 42 },
];

const STANDARD_IDENTITY_FIELD_KEYS = new Set(['fullName', 'email', 'mobileNumber']);

const formatDynamicValue = (val) => {
  if (val === null || val === undefined) return '';
  if (Array.isArray(val)) return val.join(', ');
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
};

const formatStatusLabel = (status) => {
  if (status === 'NOT_ACTIVATED') return 'Available';
  if (status === 'ACTIVATED') return 'Activated';
  if (status === 'REVOKED') return 'Revoked';
  return status || '-';
};

const formatTimestamp = (value) => {
  if (!value) return '';
  try {
    const d = new Date(value);
    if (isNaN(d.getTime())) return String(value);
    return d.toLocaleString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return String(value);
  }
};

const formatValidDays = (validDays) => {
  if (!Array.isArray(validDays) || validDays.length === 0) return 'All Days';
  return validDays
    .map((d) => (d.dayNumber ? `Day ${d.dayNumber}${d.eventDate ? ` (${d.eventDate})` : ''}` : d.eventDate || d.label || ''))
    .filter(Boolean)
    .join(', ');
};

const ExportPassesExcelModal = ({
  isOpen,
  onClose,
  event,
  eventDays = [],
  categories = [],
  dayCombinations = [],
  currentTableFilters = null,
}) => {
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [checkInFilter, setCheckInFilter] = useState('ALL');
  const [goodiesFilter, setGoodiesFilter] = useState('ALL');
  const [daySelection, setDaySelection] = useState('ALL'); // 'ALL' | 'DAY:<id>' | 'COMBO:<key>'
  const [fromSeq, setFromSeq] = useState('');
  const [toSeq, setToSeq] = useState('');
  const [searchText, setSearchText] = useState('');

  const [exporting, setExporting] = useState(false);
  const [progressText, setProgressText] = useState('');

  useScrollLock(isOpen && !!event);

  const resetFilters = () => {
    setCategoryFilter('ALL');
    setStatusFilter('ALL');
    setCheckInFilter('ALL');
    setGoodiesFilter('ALL');
    setDaySelection('ALL');
    setFromSeq('');
    setToSeq('');
    setSearchText('');
  };

  useEffect(() => {
    if (isOpen) {
      resetFilters();
      setExporting(false);
      setProgressText('');
    }
  }, [isOpen]);

  const categoryOptions = useMemo(() => {
    if (categories && categories.length > 0) {
      return categories.map((c) => ({
        code: c.categoryCode || c.passCategoryCode || c.code,
        name: c.categoryName || c.passCategoryName || c.name || c.categoryCode || c.code,
      }));
    }
    return [
      { code: 'STUDENT', name: 'Student' },
      { code: 'OTHER', name: 'Other' },
    ];
  }, [categories]);

  const hasCurrentTableFilters = useMemo(() => {
    if (!currentTableFilters) return false;
    return (
      (currentTableFilters.categoryFilter && currentTableFilters.categoryFilter !== 'ALL') ||
      (currentTableFilters.statusFilter && currentTableFilters.statusFilter !== 'ALL') ||
      (currentTableFilters.checkInFilter && currentTableFilters.checkInFilter !== 'ALL') ||
      (currentTableFilters.dayFilter && currentTableFilters.dayFilter !== 'ALL') ||
      Boolean(currentTableFilters.exactDayComboFilter) ||
      Boolean(currentTableFilters.fromSeqFilter) ||
      Boolean(currentTableFilters.toSeqFilter) ||
      Boolean(currentTableFilters.searchQuery?.trim())
    );
  }, [currentTableFilters]);

  const applyCurrentTableFilters = () => {
    if (!currentTableFilters) return;
    setCategoryFilter(currentTableFilters.categoryFilter || 'ALL');
    setStatusFilter(currentTableFilters.statusFilter || 'ALL');
    setCheckInFilter(currentTableFilters.checkInFilter || 'ALL');
    setGoodiesFilter('ALL');
    if (currentTableFilters.exactDayComboFilter?.key) {
      setDaySelection(`COMBO:${currentTableFilters.exactDayComboFilter.key}`);
    } else if (currentTableFilters.dayFilter && currentTableFilters.dayFilter !== 'ALL') {
      setDaySelection(`DAY:${currentTableFilters.dayFilter}`);
    } else {
      setDaySelection('ALL');
    }
    setFromSeq(currentTableFilters.fromSeqFilter || '');
    setToSeq(currentTableFilters.toSeqFilter || '');
    setSearchText(currentTableFilters.searchQuery || '');
    toast.success('Applied active table filters');
  };

  if (!isOpen || !event) return null;

  const handleDownloadExcel = async (e) => {
    e.preventDefault();

    if (fromSeq && toSeq && parseInt(fromSeq, 10) > parseInt(toSeq, 10)) {
      toast.error('From Sequence # cannot be greater than To Sequence #.');
      return;
    }

    setExporting(true);
    setProgressText('Fetching passes...');

    try {
      const baseParams = {
        size: 500,
        sortBy: 'sequenceNumber',
        sortDir: 'asc',
      };

      if (searchText.trim()) baseParams.search = searchText.trim();
      if (statusFilter !== 'ALL') baseParams.status = statusFilter;
      if (categoryFilter !== 'ALL') baseParams.category = categoryFilter;
      if (checkInFilter !== 'ALL') baseParams.checkInStatus = checkInFilter;

      if (daySelection.startsWith('DAY:')) {
        baseParams.eventDayId = daySelection.slice(4);
      } else if (daySelection.startsWith('COMBO:')) {
        const comboKey = daySelection.slice(6);
        const combo = dayCombinations.find((c) => c.combinationKey === comboKey);
        if (combo?.dayIds?.length > 0) {
          baseParams.exactDayIds = combo.dayIds.join(',');
        }
      }

      if (fromSeq && !isNaN(parseInt(fromSeq, 10))) {
        baseParams.fromSequence = parseInt(fromSeq, 10);
      }
      if (toSeq && !isNaN(parseInt(toSeq, 10))) {
        baseParams.toSequence = parseInt(toSeq, 10);
      }

      // Fetch first page
      const firstRes = await passService.getPassesByEvent(event.id, {
        ...baseParams,
        page: 0,
      });
      const firstData = firstRes?.data || {};
      let allPasses = Array.isArray(firstData.content) ? [...firstData.content] : [];
      const totalPages = firstData?.page?.totalPages ?? firstData?.totalPages ?? 1;

      // Fetch remaining pages if any
      for (let p = 1; p < totalPages; p++) {
        setProgressText(`Fetching passes (${p + 1}/${totalPages})...`);
        const nextRes = await passService.getPassesByEvent(event.id, {
          ...baseParams,
          page: p,
        });
        const nextContent = nextRes?.data?.content || [];
        allPasses = allPasses.concat(nextContent);
      }

      // Apply optional client-side goodies filter
      if (goodiesFilter === 'PROVIDED') {
        allPasses = allPasses.filter((p) => Boolean(p.goodiesProvided));
      } else if (goodiesFilter === 'NOT_PROVIDED') {
        allPasses = allPasses.filter((p) => !p.goodiesProvided);
      }

      if (allPasses.length === 0) {
        toast.error('No passes found matching the selected filters.');
        return;
      }

      setProgressText(`Generating Excel (${allPasses.length} passes)...`);

      // Collect all dynamic form fields (from formDetails & dynamicAnswers) across all passes
      const dynamicFieldMap = new Map();
      for (const p of allPasses) {
        if (Array.isArray(p.formDetails)) {
          for (const fd of p.formDetails) {
            if (!fd?.fieldKey || STANDARD_IDENTITY_FIELD_KEYS.has(fd.fieldKey)) continue;
            if (!dynamicFieldMap.has(fd.fieldKey)) {
              dynamicFieldMap.set(fd.fieldKey, {
                fieldKey: fd.fieldKey,
                label: fd.label || fd.fieldKey,
                displayOrder: fd.displayOrder ?? 999,
              });
            }
          }
        }
        if (p.dynamicAnswers && typeof p.dynamicAnswers === 'object') {
          for (const key of Object.keys(p.dynamicAnswers)) {
            if (!key || STANDARD_IDENTITY_FIELD_KEYS.has(key)) continue;
            if (!dynamicFieldMap.has(key)) {
              dynamicFieldMap.set(key, {
                fieldKey: key,
                label: key,
                displayOrder: 999,
              });
            }
          }
        }
      }

      const dynamicFields = Array.from(dynamicFieldMap.values()).sort(
        (a, b) => a.displayOrder - b.displayOrder
      );

      const dynamicColumns = dynamicFields.map((df) => ({
        key: `dyn_${df.fieldKey}`,
        header: df.label,
        minWidth: 16,
        maxWidth: 36,
      }));

      const allColumns = [...BASE_EXCEL_COLUMNS, ...dynamicColumns];

      const rows = allPasses.map((p) => {
        const dynamicRowValues = {};
        for (const df of dynamicFields) {
          const fromDetails = Array.isArray(p.formDetails)
            ? p.formDetails.find((fd) => fd.fieldKey === df.fieldKey)?.value
            : undefined;
          const rawVal =
            fromDetails !== undefined ? fromDetails : p.dynamicAnswers?.[df.fieldKey];
          dynamicRowValues[`dyn_${df.fieldKey}`] = formatDynamicValue(rawVal);
        }

        return {
          sequenceNumber: p.sequenceNumber ?? '',
          passNumber: p.passNumber || '',
          uniqueCode: p.uniqueCode || '',
          id: p.id || '',
          eventCode: p.eventCode || event?.eventCode || '',
          eventName: p.eventName || event?.name || '',
          categoryName: p.categoryName || p.category || p.categoryCode || '',
          categoryCode: p.categoryCode || p.category || '',
          status: formatStatusLabel(p.status),
          activationMode: p.activationMode || '',
          qrRequired: p.qrRequired === false ? 'No' : 'Yes',
          generatedAt: p.generatedAt ? formatTimestamp(p.generatedAt) : '',
          activatedAt: p.activatedAt ? formatTimestamp(p.activatedAt) : '',
          attendeeName: p.attendeeName || p.dynamicAnswers?.fullName || '',
          attendeeEmail: p.attendeeEmail || p.dynamicAnswers?.email || '',
          attendeeMobileNumber: p.attendeeMobileNumber || p.dynamicAnswers?.mobileNumber || '',
          attendeeOrganization: p.attendeeOrganization || p.organization || '',
          attendeeDesignation: p.attendeeDesignation || p.designation || '',
          attendeeCollege: p.attendeeCollege || p.collegeName || p.college || '',
          attendeeCourse: p.attendeeCourse || p.course || '',
          attendeeYearSemester: p.attendeeYearSemester || p.yearSemester || '',
          attendeeStudentId: p.attendeeStudentId || p.studentId || '',
          allottedTo: p.allottedTo || '',
          checkInStatus: p.checkedIn ? 'Checked In' : 'Not Checked In',
          checkInCount: p.checkInCount ?? (p.checkedIn ? 1 : 0),
          lastCheckedInAt: p.lastCheckedInAt ? formatTimestamp(p.lastCheckedInAt) : '',
          goodiesProvided: p.goodiesProvided ? 'Yes' : 'No',
          goodiesProvidedAt: p.goodiesProvidedAt ? formatTimestamp(p.goodiesProvidedAt) : '',
          goodiesProvidedByName: p.goodiesProvidedByName || '',
          validDays: formatValidDays(p.validDays),
          ...dynamicRowValues,
        };
      });

      const dateStamp = new Date().toISOString().slice(0, 10);
      const safeCode = (event.eventCode || event.name || 'event')
        .replace(/[^A-Za-z0-9_-]/g, '_')
        .slice(0, 30);

      exportToExcel({
        rows,
        columns: allColumns,
        fileName: `${safeCode}_passes_${dateStamp}.xlsx`,
        sheetName: `${safeCode} Passes`,
      });

      toast.success(`Downloaded Excel with ${allPasses.length} pass${allPasses.length === 1 ? '' : 'es'}!`);
      onClose();
    } catch (err) {
      console.error('Excel export failed:', err);
      toast.error(err?.message || 'Failed to export passes to Excel');
    } finally {
      setExporting(false);
      setProgressText('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl border border-gray-100 overflow-hidden max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-600 to-teal-600 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center text-white shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-white leading-tight">
                Download Passes (Excel)
              </h3>
              <p className="text-xs text-emerald-100">
                Apply filters below and export as a genuine <span className="font-mono font-bold">.xlsx</span> sheet
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleDownloadExcel} className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {/* Quick Actions Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100">
            <div className="flex items-center gap-1.5 text-xs font-bold text-gray-700">
              <Filter className="w-3.5 h-3.5 text-emerald-600" />
              <span>Export Filters</span>
            </div>
            <div className="flex items-center gap-2">
              {hasCurrentTableFilters && (
                <button
                  type="button"
                  onClick={applyCurrentTableFilters}
                  disabled={exporting}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-purple-50 text-purple-700 border border-purple-200 hover:bg-purple-100 transition disabled:opacity-50"
                >
                  <Sparkles className="w-3 h-3" /> Use Table Filters
                </button>
              )}
              <button
                type="button"
                onClick={resetFilters}
                disabled={exporting}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-gray-100 text-gray-600 hover:bg-gray-200 transition disabled:opacity-50"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
          </div>

          {/* Search */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Search (Optional)
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                disabled={exporting}
                placeholder="Pass #, attendee name, email..."
                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              />
            </div>
          </div>

          {/* Filter Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {/* Category */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Pass Category
              </label>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                disabled={exporting}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              >
                <option value="ALL">All Categories</option>
                {categoryOptions.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.code})
                  </option>
                ))}
              </select>
            </div>

            {/* Pass Status */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Pass Status
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                disabled={exporting}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              >
                <option value="ALL">All Statuses</option>
                <option value="NOT_ACTIVATED">Available (Not Activated)</option>
                <option value="ACTIVATED">Activated</option>
                <option value="REVOKED">Revoked</option>
              </select>
            </div>

            {/* Check-in Status */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Check-In Status
              </label>
              <select
                value={checkInFilter}
                onChange={(e) => setCheckInFilter(e.target.value)}
                disabled={exporting}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              >
                <option value="ALL">All Entries</option>
                <option value="CHECKED_IN">Checked In</option>
                <option value="NOT_CHECKED_IN">Not Checked In</option>
              </select>
            </div>

            {/* Goodies Status */}
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                Goodies Status
              </label>
              <select
                value={goodiesFilter}
                onChange={(e) => setGoodiesFilter(e.target.value)}
                disabled={exporting}
                className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              >
                <option value="ALL">All</option>
                <option value="PROVIDED">Goodies Provided</option>
                <option value="NOT_PROVIDED">Goodies Not Provided</option>
              </select>
            </div>
          </div>

          {/* Permitted Day / Day Combination */}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1">
              Permitted Day / Combination
            </label>
            <select
              value={daySelection}
              onChange={(e) => setDaySelection(e.target.value)}
              disabled={exporting}
              className="w-full px-3 py-2 bg-white border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
            >
              <option value="ALL">All Days &amp; Combinations</option>
              {eventDays.length > 0 && (
                <optgroup label="By Event Day (Includes Multi-Day Passes)">
                  {eventDays.map((d) => (
                    <option key={d.id} value={`DAY:${d.id}`}>
                      Day {d.dayNumber} {d.eventDate ? `(${d.eventDate})` : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              {dayCombinations.length > 0 && (
                <optgroup label="By Exact Day Combination">
                  {dayCombinations.map((c) => (
                    <option key={c.combinationKey} value={`COMBO:${c.combinationKey}`}>
                      {c.label} ({c.total} passes)
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          {/* Sequence Range */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                From Sequence #
              </label>
              <input
                type="number"
                min="1"
                value={fromSeq}
                onChange={(e) => setFromSeq(e.target.value)}
                disabled={exporting}
                placeholder="e.g. 1"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1">
                To Sequence #
              </label>
              <input
                type="number"
                min="1"
                value={toSeq}
                onChange={(e) => setToSeq(e.target.value)}
                disabled={exporting}
                placeholder="e.g. 500"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-xs sm:text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-gray-50"
              />
            </div>
          </div>

          {/* Info Note */}
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              Exports a formatted <span className="font-mono font-bold">.xlsx</span> Excel workbook containing Pass #, Category, Status, Check-in, Goodies, Attendee details, Allotment, and Valid Days.
            </div>
          </div>

          {/* Footer */}
          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2 border-t border-gray-100">
            <button
              type="button"
              onClick={onClose}
              disabled={exporting}
              className="px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={exporting}
              className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow transition disabled:opacity-60 flex items-center justify-center gap-1.5"
            >
              {exporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{progressText || 'Exporting...'}</span>
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <span>Download Excel (.xlsx)</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ExportPassesExcelModal;
