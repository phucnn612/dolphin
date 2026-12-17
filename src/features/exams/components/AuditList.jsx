export default function AuditList({issues, warnings, onEdit}) {
    const rows = issues.map((errors,i) => ({i,errors,notes:warnings[i]}))
        .filter(row => row.errors.length || row.notes.length);
    if (!rows.length) return null;
    return <details className="rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <summary className="cursor-pointer font-semibold">Kiểm tra đề · {issues.length} câu · {issues.length-rows.length} câu chưa phát hiện lỗi · {rows.filter(r => r.errors.length).length} câu lỗi · {rows.filter(r => !r.errors.length && r.notes.length).length} câu cần xem lại</summary>
        <div className="mt-2 max-h-48 overflow-auto">
            {rows.map(({i,errors,notes}) => <button type="button" className="block w-full text-left py-2 border-t border-amber-200 hover:underline"
                key={i} onClick={() => onEdit(i)}>
                <b>Câu {i+1}</b> {errors.length > 0 && <span className="text-red-700"> · Nghiêm trọng · {errors.join(' · ')}</span>}
                {notes.length > 0 && ' · Cần kiểm tra · ' + notes.join(' · ')}
            </button>)}
        </div>
    </details>;
}
