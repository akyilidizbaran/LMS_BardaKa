import PyPDF2
with open('LMS_Yazilim_Sozlesmesi_v2.pdf','rb') as f:
    reader = PyPDF2.PdfReader(f)
    for i,page in enumerate(reader.pages):
        text = page.extract_text() or ''
        print(f'--- PAGE {i+1} ---')
        print(text[:1200])
        print()
        if i >= 6:
            break
