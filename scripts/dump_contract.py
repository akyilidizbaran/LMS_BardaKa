import PyPDF2
with open('LMS_Yazilim_Sozlesmesi_v2.pdf', 'rb') as f:
    reader = PyPDF2.PdfReader(f)
    with open('contract_text.txt', 'w', encoding='utf-8') as out:
        for i,page in enumerate(reader.pages):
            text = page.extract_text() or ''
            out.write(f'--- PAGE {i+1} ---\n{text}\n')
